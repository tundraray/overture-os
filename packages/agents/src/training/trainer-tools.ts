import type { Logger } from '@overture-os/common';
import {
  DeepAgentContentSchema,
  DocumentRefSchema,
  RunNumbersSchema,
  TaskStatusSchema,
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
  MessagesRepository,
  RuntimeModelCallsRepository,
  SettingsRepository,
  TrainingsRepository,
} from '@overture-os/db';
import type { TaskControl } from '@overture-os/runtime';
import { z } from 'zod';

import type { AccessGate } from '../access-gate';
import { REPORT_PLATFORM_RULE } from '../deep/deep-definition';
import {
  pinnedSkills,
  type RecordHeader,
  type RecordLibrary,
} from '../start/record-library';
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
import { behaviourProfile } from './behaviour-profile';
import {
  answerOf,
  firstPhrase,
  type PastRunTree,
  pastRunTree,
  profiledCalls,
  readPastRun,
  runsOf,
  storedAnswer as storedAnswerOf,
} from './past-run';
import { roundStandings, trainingStatus } from './recommendations';
import { readRunProfile } from './run-profile';
import { reportDocument } from './trainer-step';
import {
  pastTaskIds,
  reAsksOf,
  type TrainingBase,
  trainingBase,
} from './training-reads';
import {
  pinnedVersionIds,
  skillChanges,
  versionSkills,
} from './version-skills';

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

export interface TrainerToolsDeps {
  readonly trainingRows: Pick<TrainingsRepository, 'find' | 'ofAgent'>;
  readonly agentRows: Pick<
    AgentsRepository,
    'findVersion' | 'trainingVersions' | 'findAny' | 'findVersions'
  >;
  readonly conversationRows: Pick<
    ConversationsRepository,
    'pastTasks' | 'serversCalled' | 'find' | 'findMany'
  >;
  readonly memoryRows: Pick<MemoriesRepository, 'listLive'>;
  readonly messageRows: Pick<MessagesRepository, 'runEntryCounts'>;
  readonly modelCallRows: Pick<RuntimeModelCallsRepository, 'listTasks'>;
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
      'The id of a past task (its conversation), as past_tasks lists it, or of a replay of this training',
    ),
});

const DocumentArgsSchema = ConversationArgsSchema.extend({
  document: DocumentRefSchema.shape.id.describe(
    'The number of the document, as read_past_task lists it',
  ),
  ...PageArgsShape,
});

const NoArgsSchema = z.object({});

/** A read's result and the counts its log names: tasks, replays and attempts in the answer. */
interface ReadAnswer {
  readonly result: ToolRunResult;
  readonly counts?: {
    readonly tasks?: number;
    readonly replays?: number;
    readonly attempts?: number;
  };
}

const NO_SUCH_PAST_TASK: ToolRunResult = {
  kind: 'refused',
  reason: 'invalid_arguments',
  text: 'There is no such past task.',
};

/** The replays of the training's rounds: of the base in the latest round, of every attempt. */
function replaysOf(training: AgentTrainingRow): Set<string> {
  return new Set(
    [
      ...training.baseReplays.map((replay) => replay.replayId),
      ...training.attempts.flatMap((attempt) =>
        attempt.pairs.map((pair) => pair.replayId),
      ),
    ].filter((id) => id !== null),
  );
}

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
    ): Promise<ReadAnswer>;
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
        const { result, counts } = await tool.run(args, base, {
          caller,
          callId,
        });
        logger.info('trainer read', {
          ...counts,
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

  /**
   * What the conversation the model named is to the trainer: a replay of its own training, a past task of the trained
   * agent for the training's starter, or `null` — a run it may not read.
   */
  async function readableRun(
    caller: ToolCaller,
    training: AgentTrainingRow,
    conversation: string,
  ): Promise<'replay' | 'past_task' | null> {
    if (replaysOf(training).has(conversation)) return 'replay';
    const found = await pastTaskIds(deps, caller.ownerId, training.agentId, {
      conversationId: conversation,
    });
    return found.length > 0 ? 'past_task' : null;
  }

  const profileRows = {
    messages: deps.messageRows,
    modelCalls: deps.modelCallRows,
  };

  /** A run's profile over the tree it is in. */
  const profileOf = (past: PastRunTree) =>
    readRunProfile(profileRows, past.tree, past.conversation);

  const pastTasks = readTool({
    name: PAST_TASKS_TOOL,
    description: `List up to ${PAST_TASKS_MAX} past tasks of the trained agent, newest first, and the tasks of this round: the conversation id, the date, the first phrase of the task, whether the round replays it and the numbers of its run — how it ended, time, steps, model and tool calls, subagents, tokens, cost, errors by kind and how many times the user asked again after it. With the list comes the behaviour profile of the round's tasks: calls repeated with the same arguments and how many times, the largest tool results, the most called tools, errors by kind, the spend of each subagent and the most expensive model calls.`,
    argsSchema: NoArgsSchema,
    async run(_args, { training }, { caller, callId }) {
      const all = await pastTaskIds(deps, caller.ownerId, training.agentId);
      const inRound = new Set(
        training.baseReplays.map((replay) => replay.pastConversationId),
      );
      const ids = [
        ...all.slice(0, PAST_TASKS_MAX),
        ...all.slice(PAST_TASKS_MAX).filter((id) => inRound.has(id)),
      ];
      const listed = await Promise.all(
        ids.map(async (id) => {
          const past = await pastRunTree(deps, id);
          const [profile, text, reAsks] = await Promise.all([
            profileOf(past),
            history.taskText(id),
            past.row.parentId === null
              ? []
              : reAsksOf(history, past.row.parentId, id),
          ]);
          return {
            past,
            profile,
            entry: {
              conversation: id,
              date: past.task.createdAt.toISOString(),
              task: firstPhrase(text),
              inRound: inRound.has(id),
              // A past task's re-asks are the user's messages in its chat after its report.
              numbers: RunNumbersSchema.parse({
                ...profile,
                reAsks: reAsks.length,
              }),
            },
          };
        }),
      );
      const round = listed.filter(({ entry }) => entry.inRound);
      const calls = await Promise.all(
        round.map(({ past }) => profiledCalls(history, past)),
      );
      const behaviour = behaviourProfile(
        calls.flat(),
        round.map(({ past, profile }) => ({
          conversation: past.conversation,
          profile,
        })),
      );
      return {
        result: await storedAnswer(callId, {
          tasks: listed.map(({ entry }) => entry),
          behaviour,
        }),
        counts: { tasks: listed.length },
      };
    },
  });

  const readPastTask = readTool({
    name: READ_PAST_TASK_TOOL,
    description:
      "Read one past task of the trained agent, or one replay of this training, by its conversation id: the task, the tool calls of the deep agent and its subagents with their outcomes, call IDs and procedure operation origins, the short answer, the user's messages after the report, the documents of its notepad and the profile of the run — its numbers, the spend by model, by the run's agent and each subagent, and every model call with its cost.",
    argsSchema: ConversationArgsSchema,
    async run({ conversation }, { training }, { caller, callId }) {
      const run = await readableRun(caller, training, conversation);
      if (run === null) return { result: NO_SUCH_PAST_TASK };
      const past = await pastRunTree(deps, conversation);
      const [value, profile] = await Promise.all([
        readPastRun(deps, past),
        profileOf(past),
      ]);
      // A past task's re-asks are the user's messages in its chat after its report; a replay has none.
      return {
        result: await storedAnswer(callId, {
          ...value,
          profile: { ...profile, reAsks: value.reAsks.length },
        }),
        counts: run === 'replay' ? { replays: 1 } : { tasks: 1 },
      };
    },
  });

  const readPastDocument = readTool({
    name: READ_PAST_DOCUMENT_TOOL,
    description:
      'Read a page of a document of a past task or of a replay of this training by its conversation id and the document number: lines from offset (1 = first), at most limit lines and one page of a bounded size. The report of the run is its document marked report; a run without one has only its answer, as read_past_task gives it.',
    argsSchema: DocumentArgsSchema,
    async run(args, { training }, { caller }) {
      const run = await readableRun(caller, training, args.conversation);
      const document =
        run === null
          ? undefined
          : await documentRows.findInNotepad(
              { runId: args.conversation },
              args.document,
            );
      if (document === undefined)
        return {
          result: {
            kind: 'refused',
            reason: 'invalid_arguments',
            text: 'There is no such document of a past task or of a replay of this training.',
          },
        };
      const page = await readPage(
        deps.settingsRows,
        maskSecrets(document.text),
        args,
      );
      return {
        result: pageAnswer(page, args.offset, [
          `Document ${document.id}: ${maskSecrets(document.title)}`,
        ]),
      };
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
          result: {
            kind: 'done',
            outcome: 'empty',
            text: 'The agent has no memory records.',
          },
        };
      return {
        result: await storedAnswer(
          callId,
          records.map((record) => ({
            description: record.description,
            text: record.lastText,
            updatedAt: record.changedAt.toISOString(),
          })),
        ),
      };
    },
  });

  /**
   * The attempts of the agent in all the trainings the caller started, the trainer's own included, round by round: the
   * training, the round, the number, the version with its hypothesis and content, its skills against the base's, the
   * outcome, the standing with the recommendations that chose it and when it was switched on.
   */
  async function attemptHistory(
    agentId: string,
    ownerId: string,
    headers: readonly RecordHeader[],
  ) {
    const trainings = await deps.trainingRows.ofAgent(agentId, ownerId);
    // The bases come in the same read: an attempt's skills are told against its training's base.
    const versions = await deps.agentRows.findVersions(
      trainings.flatMap(({ training }) =>
        [
          training.baseVersionId,
          ...training.attempts.map((attempt) => attempt.versionId),
        ].flatMap((id) => id ?? []),
      ),
    );
    const contents = new Map(
      versions.map((version) => [
        version.id,
        DeepAgentContentSchema.parse(version.content),
      ]),
    );
    const skillRows = await deps.agentRows.findVersions(
      pinnedVersionIds([...contents.values()]),
    );
    // A test run that made its agent has no base: every skill of its attempts is attached.
    const contentOf = (versionId: string | null) =>
      versionId === null ? undefined : contents.get(versionId);
    const skillsOf = (
      versionId: string | null,
      training: { id: string; baseVersionId: string | null },
    ) => {
      const content = contentOf(versionId);
      return content === undefined
        ? []
        : versionSkills(
            content,
            contentOf(training.baseVersionId) ?? null,
            skillRows,
            { trainingId: training.id, ownerId, headers },
          );
    };
    return trainings.flatMap(({ training, status }) => {
      const baseSkills = skillsOf(training.baseVersionId, training);
      const rounds = [
        ...new Set(training.attempts.map((attempt) => attempt.round)),
      ];
      return rounds.flatMap((round) => {
        // The standings only: the payback the spend gives is not part of the history.
        const { attempts, standings } = roundStandings({
          training,
          round,
          versions,
          status: trainingStatus(TaskStatusSchema.parse(status)),
          spentUsd: 0,
        });
        return attempts.map(({ attempt, version }, index) => ({
          training: training.id,
          round,
          number: attempt.number,
          version: version.number,
          hypothesis: version.hypothesis,
          content: version.content,
          skills: skillChanges(baseSkills, skillsOf(version.id, training)),
          outcome: attempt.outcome,
          standing: standings[index] ?? null,
          activatedAt: attempt.activatedAt,
        }));
      });
    });
  }

  const agentDefinition = readTool({
    name: AGENT_DEFINITION_TOOL,
    description:
      "Read the version of the agent you work on — the base version of a training, the latest version of a test run: its number, the number of the agent's active version now, its content (prompts, subagents, servers, scripts, procedures, flags), the name, description and text of each of its skills, and the tools of its servers, with whether each only reads. With it comes the history of the agent's attempts in all its trainings: the training, the round, the number, the version with its hypothesis and content, the skills it attached to and removed from the base and the skills it drafted with their content, the outcome of its check, the recommendations that chose it and when it was switched on.",
    argsSchema: NoArgsSchema,
    async run(_args, { training, number, content }, { caller, callId }) {
      const servers = [
        ...new Set([
          ...content.servers,
          ...content.subagents.flatMap((subagent) => subagent.servers),
        ]),
      ];
      // The version's skills at the versions it pins, as a run of the one who trains loads them (KD-2).
      const [tools, visible, agent] = await Promise.all([
        deps.registry.declaredMcpTools(servers),
        deps.library.listVisible(caller.ownerId),
        deps.agentRows.findAny(training.agentId),
      ]);
      const attempts = await attemptHistory(
        training.agentId,
        caller.ownerId,
        visible,
      );
      const { kept: skills } = await pinnedSkills(
        deps.library,
        visible,
        content.skills,
        caller.ownerId,
      );
      return {
        result: await storedAnswer(callId, {
          platformRule: `${REPORT_PLATFORM_RULE} No version of the agent changes this: neither the presence nor the absence of the document is a reason to change the agent.`,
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
          attempts,
        }),
        counts: { attempts: attempts.length },
      };
    },
  });

  const testResults = readTool({
    name: TEST_RESULTS_TOOL,
    description:
      'Read the tests of the last judged round: each task and expected result, the verdict and its reason, and the runs of its test with their tool calls, call IDs, procedure operation origins and outcomes (recorded — a changing call that was not sent) and its report: the report document, else the last answer of the run, or the error of a failed one.',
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
                : ((await reportDocument(deps, slot.runId)) ??
                  answerOf(await deps.tasks.get(slot.runId, caller.ownerId))),
          };
        }),
      );
      return { result: await storedAnswer(callId, tests) };
    },
  });

  const listModels = readTool({
    name: LIST_MODELS_TOOL,
    description:
      'List the chat models the user may use now, to pick a model for the agent or a subagent: the id to put in propose_version, prices in USD per million tokens (input, output, cache write, cache read, and higher prices above a long-context threshold), reasoning levels, vision, PDF input, context window, longest answer, whether it can call tools, and its description.',
    argsSchema: NoArgsSchema,
    async run(_args, _base, { caller, callId }) {
      const models = await deps.access.chatModels(caller.ownerId);
      const result = await storedAnswer(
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
      return { result };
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
