import type { Logger } from '@overture-os/common';
import {
  DocumentRefSchema,
  TEST_RUN_TOOLS,
  TRAINER_TOOLS,
} from '@overture-os/contracts';
import { roundJudged } from './test-run-phase';
import type {
  AgentTrainingRow,
  AgentsRepository,
  ConversationsRepository,
  DocumentsRepository,
  MemoriesRepository,
  SettingsRepository,
  TrainingsRepository,
} from '@overture-os/db';
import type { TaskControl } from '@overture-os/runtime';
import { z } from 'zod';

import type { AccessGate } from '../access-gate';
import { listedSkills, type RecordLibrary } from '../start/record-library';
import type { History } from '../session/history';
import {
  PageArgsShape,
  pageAnswer,
  readPage,
} from '../tools/results/large-result';
import type {
  OutsideAgentTool,
  ToolCaller,
  ToolRunResult,
} from '../tools/tool';
import type { ToolRegistry } from '../tools/tool-registry';
import {
  firstPhrase,
  pastRun,
  readPastRun,
  runsOf,
  storedAnswer as storedAnswerOf,
} from './past-run';
import { reportDocument } from './trainer-step';
import {
  pastTaskIds,
  reAsksOf,
  type TrainingBase,
  trainingBase,
} from './training-reads';

const [
  PAST_TASKS_TOOL,
  READ_PAST_TASK_TOOL,
  READ_PAST_DOCUMENT_TOOL,
  AGENT_MEMORY_TOOL,
  AGENT_DEFINITION_TOOL,
] = TRAINER_TOOLS;
const LIST_MODELS_TOOL = TRAINER_TOOLS[7];
const TEST_RESULTS_TOOL = TEST_RUN_TOOLS[4];

/** The most past tasks the list shows, newest first (design-training.md). */
const PAST_TASKS_MAX = 20;
const NO_SUCH_TASK = 'There is no such past task.';

export interface TrainerToolsDeps {
  readonly trainingRows: Pick<TrainingsRepository, 'find'>;
  readonly agentRows: Pick<
    AgentsRepository,
    'findVersion' | 'trainingVersions' | 'findAny'
  >;
  readonly conversationRows: Pick<
    ConversationsRepository,
    'pastTasks' | 'serversCalled' | 'find' | 'findMany'
  >;
  readonly memoryRows: Pick<MemoriesRepository, 'listLive'>;
  readonly documentRows: Pick<
    DocumentsRepository,
    'listNotepad' | 'findInNotepad' | 'latestReport'
  >;
  readonly settingsRows: Pick<SettingsRepository, 'read'>;
  readonly history: Pick<History, 'after' | 'taskText'>;
  readonly tasks: Pick<TaskControl, 'get' | 'listTree'>;
  readonly access: Pick<AccessGate, 'tools' | 'chatModels'>;
  readonly registry: Pick<ToolRegistry, 'declaredMcpTools'>;
  /** The skills of the trained version for `agent_definition` (agent-guidance DC-5). */
  readonly library: Pick<RecordLibrary, 'skills' | 'listVisible'>;
  readonly maskSecrets: (text: string) => string;
  readonly logger: Logger;
}

const ConversationArgsSchema = z.object({
  conversation: z
    .uuid()
    .describe(
      'The id of a past task (its conversation), as past_tasks lists it',
    ),
});

const DocumentArgsSchema = ConversationArgsSchema.extend({
  document: DocumentRefSchema.shape.id.describe(
    'The number of the document, as read_past_task lists it',
  ),
  ...PageArgsShape,
});

const NoArgsSchema = z.object({});

/**
 * The trainer's reads (design-training.md, KD-1, KD-2) of the trained agent. The agent is the training row's of the caller's tree; a past task given by the model is
 * read only when it is one of that agent's past tasks by the start's rule. Reads give a stored result: the full
 * one under the call's id, a wrapper to the model when it is long; everything is masked; no user is named.
 */
export function createTrainerTools(deps: TrainerToolsDeps) {
  const logger = deps.logger.child({ service: 'agents.trainer-tools' });
  const { history, documentRows, maskSecrets } = deps;

  /** A read's answer: the value masked and stored whole, the model's text a wrapper past the stored threshold. */
  const storedAnswer = (callId: string, value: unknown) =>
    storedAnswerOf(deps, callId, value);

  /** A read tool: its call gets the training and is logged with its ids and the length of the answer. */
  function readTool<Args extends Record<string, unknown>>(tool: {
    readonly name: string;
    readonly description: string;
    readonly argsSchema: z.ZodType<Args>;
    run(
      args: Args,
      base: TrainingBase,
      input: { readonly caller: ToolCaller; readonly callId: string },
    ): Promise<ToolRunResult>;
  }): OutsideAgentTool<Args> {
    return {
      name: tool.name,
      description: tool.description,
      argsSchema: tool.argsSchema,
      mode: 'outside',
      async execute({ args, caller, callId }) {
        const base = await trainingBase(deps, caller);
        if ('kind' in base) return base;
        const { training } = base;
        const result = await tool.run(args, base, { caller, callId });
        logger.info('trainer read', {
          tool: tool.name,
          trainingId: training.id,
          agentId: training.agentId,
          callId,
          conversation:
            typeof args.conversation === 'string' ? args.conversation : null,
          outcome: result.kind === 'done' ? result.outcome : result.reason,
          chars:
            result.kind === 'done'
              ? (result.stored?.text ?? result.text).length
              : 0,
        });
        return result;
      },
    };
  }

  /** Whether the conversation is a past task of the training's agent for the training's starter. */
  async function isPastTask(
    caller: ToolCaller,
    training: AgentTrainingRow,
    conversation: string,
  ): Promise<boolean> {
    const found = await pastTaskIds(deps, caller.ownerId, training.agentId, {
      conversationId: conversation,
    });
    return found.length > 0;
  }

  const pastTasks = readTool({
    name: PAST_TASKS_TOOL,
    description: `List up to ${PAST_TASKS_MAX} past tasks of the trained agent, newest first: the conversation id, the date, the first phrase of the task, how it ended and how many times the user asked again after it.`,
    argsSchema: NoArgsSchema,
    async run(_args, { training }, { caller, callId }) {
      const ids = (
        await pastTaskIds(deps, caller.ownerId, training.agentId)
      ).slice(0, PAST_TASKS_MAX);
      const listed = await Promise.all(
        ids.map(async (id) => {
          const { row, task } = await pastRun(deps, id);
          return {
            conversation: id,
            date: task.createdAt.toISOString(),
            task: firstPhrase(await history.taskText(id)),
            status: task.status,
            reAsks:
              row.parentId === null
                ? 0
                : (await reAsksOf(history, row.parentId, id)).length,
          };
        }),
      );
      return storedAnswer(callId, listed);
    },
  });

  const readPastTask = readTool({
    name: READ_PAST_TASK_TOOL,
    description:
      "Read one past task of the trained agent by its conversation id: the task, the tool calls of the deep agent and its subagents with their outcomes, call IDs and procedure operation origins, the short answer, the user's messages after the report and the documents of its notepad.",
    argsSchema: ConversationArgsSchema,
    async run({ conversation }, { training }, { caller, callId }) {
      if (!(await isPastTask(caller, training, conversation)))
        return {
          kind: 'refused',
          reason: 'invalid_arguments',
          text: NO_SUCH_TASK,
        };
      const value = await readPastRun(deps, conversation);
      return storedAnswer(callId, value);
    },
  });

  const readPastDocument = readTool({
    name: READ_PAST_DOCUMENT_TOOL,
    description:
      'Read a page of a document of a past task by the conversation id and the document number: lines from offset (1 = first), at most limit lines and one page of a bounded size. The report of the run is its document marked report.',
    argsSchema: DocumentArgsSchema,
    async run(args, { training }, { caller }) {
      const document = (await isPastTask(caller, training, args.conversation))
        ? await documentRows.findInNotepad(
            { runId: args.conversation },
            args.document,
          )
        : undefined;
      if (document === undefined)
        return {
          kind: 'refused',
          reason: 'invalid_arguments',
          text: 'There is no such document of a past task.',
        };
      const page = await readPage(
        deps.settingsRows,
        maskSecrets(document.text),
        args,
      );
      return pageAnswer(page, args.offset, [
        `Document ${document.id}: ${maskSecrets(document.title)}`,
      ]);
    },
  });

  const agentMemory = readTool({
    name: AGENT_MEMORY_TOOL,
    description:
      "Read the trained agent's memory records of scope agent: description, text and when each changed, most recently changed first.",
    argsSchema: NoArgsSchema,
    async run(_args, { training }, { callId }) {
      // The query by the agent's id holds agent-scope records only: a record of a user has no agent. The
      // trainer sees only live records (memory-hygiene, Data Model rule 4).
      const records = await deps.memoryRows.listLive({
        agentId: training.agentId,
      });
      if (records.length === 0)
        return {
          kind: 'done',
          outcome: 'empty',
          text: 'The agent has no memory records.',
        };
      return storedAnswer(
        callId,
        records.map((record) => ({
          description: record.description,
          text: record.lastText,
          updatedAt: record.changedAt.toISOString(),
        })),
      );
    },
  });

  const agentDefinition = readTool({
    name: AGENT_DEFINITION_TOOL,
    description:
      "Read the version of the agent you work on — the base version of a training, the latest version of a test run: its number, the number of the agent's active version now, its content (prompts, subagents, servers, scripts, procedures, flags), the name, description and text of each of its skills, and the tools of its servers, with whether each only reads.",
    argsSchema: NoArgsSchema,
    async run(_args, { training, number, content }, { caller, callId }) {
      const servers = [
        ...new Set([
          ...content.servers,
          ...content.subagents.flatMap((subagent) => subagent.servers),
        ]),
      ];
      const tools = await deps.registry.declaredMcpTools(servers);
      // The version's skills that the list of the one who trains holds (plugins design-skills.md, KD-1).
      const skills = await listedSkills(
        deps.library,
        await deps.library.listVisible(caller.ownerId),
        content.skills,
      );
      const agent = await deps.agentRows.findAny(training.agentId);
      return storedAnswer(callId, {
        version: number,
        activeVersion: agent?.version ?? null,
        content,
        skills: skills.map((skill) => ({
          name: skill.name,
          description: skill.description,
          text: skill.content.text,
        })),
        tools: tools.map((tool) => ({
          name: tool.name,
          readOnly: tool.mcp.readOnly,
          description: tool.description,
        })),
      });
    },
  });

  const testResults = readTool({
    name: TEST_RESULTS_TOOL,
    description:
      'Read the tests of the last judged round: each task and expected result, the verdict and its reason, and the runs of its test with their tool calls, call IDs, procedure operation origins and outcomes (recorded — a changing call that was not sent) and its report.',
    argsSchema: NoArgsSchema,
    async run(_args, { training }, { caller, callId }) {
      let round = Math.max(
        0,
        ...training.tests.map((test) => test.rounds.length),
      );
      while (round > 0 && !roundJudged(training.tests, round)) round -= 1;
      const tests = await Promise.all(
        training.tests.map(async ({ task, expected, rounds }, index) => {
          const slot = rounds[round - 1];
          return {
            number: index + 1,
            task,
            expected,
            verdict: slot?.verdict ?? null,
            reason: slot?.reason ?? null,
            runs:
              slot?.runId == null
                ? []
                : await runsOf(deps, slot.runId, caller.rootId, caller.ownerId),
            report:
              slot?.runId == null
                ? null
                : ((await reportDocument(deps, slot.runId)) ?? null),
          };
        }),
      );
      return storedAnswer(callId, tests);
    },
  });

  const listModels = readTool({
    name: LIST_MODELS_TOOL,
    description:
      'List the chat models the user may use now, to pick a model for the agent or a subagent: the id to put in propose_version, prices in USD per million tokens (input, output, cache write, cache read, and higher prices above a long-context threshold), reasoning levels, vision, PDF input, context window, longest answer, whether it can call tools, and its description.',
    argsSchema: NoArgsSchema,
    async run(_args, _base, { caller, callId }) {
      const models = await deps.access.chatModels(caller.ownerId);
      return storedAnswer(
        callId,
        models.map((model) => ({
          id: model.id,
          name: model.name,
          prices: model.prices,
          longContext: model.longContext,
          reasoningLevels: model.reasoningLevels,
          vision: model.vision,
          pdfInput: model.pdfInput,
          contextWindowTokens: model.contextWindowTokens,
          maxOutputTokens: model.maxOutputTokens,
          toolCalling: model.toolCalling,
          description: model.description,
        })),
      );
    },
  });

  return [
    listModels,
    testResults,
    pastTasks,
    readPastTask,
    readPastDocument,
    agentMemory,
    agentDefinition,
  ];
}
