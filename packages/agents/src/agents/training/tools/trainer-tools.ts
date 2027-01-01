import { z } from 'zod';

import type { Logger } from '@overture-os/common';
import {
  DeepAgentContentSchema,
  DocumentRefSchema,
  RunNumbersSchema,
  TRAINER_TOOLS,
} from '@overture-os/contracts';
import type {
  AgentsRepository,
  ConversationsRepository,
  DocumentsRepository,
  MemoriesRepository,
  MessagesRepository,
  RuntimeModelCallsRepository,
  SettingsRepository,
  TrainingChecksRepository,
  TrainingsRepository,
} from '@overture-os/db';
import type { TaskControl } from '@overture-os/runtime';

import type { History } from '../../../session';
import type { AccessGate } from '../../../shared';
import {
  pinnedSkills,
  REPORT_PLATFORM_RULE,
  type RecordHeader,
  type RecordLibrary,
} from '../../../start';
import {
  pageAnswer,
  PageArgsShape,
  readPage,
  refused,
  type OutsideAgentTool,
  type ToolCaller,
  type ToolRegistry,
  type ToolRunResult,
} from '../../../tools';
import { behaviourProfile } from '../assessment/behaviour-profile';
import {
  firstPhrase,
  pastRunTree,
  profiledCalls,
  readPastRun,
  storedAnswer as storedAnswerOf,
  type PastRunTree,
} from '../assessment/past-run';
import { readRunProfile } from '../assessment/run-profile';
import { checkVersionIds } from '../check/comparison';
import {
  earlierCriteria,
  pastTaskIds,
  reAsksOf,
  trainedAgent,
  trainingHistory,
  type TrainedAgent,
} from '../training-reads';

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

/** The most past tasks the list shows, newest first. */
const PAST_TASKS_MAX = 20;

export interface TrainerToolsDeps {
  readonly trainingRows: Pick<TrainingsRepository, 'find' | 'ofAgent'>;
  readonly agentRows: Pick<
    AgentsRepository,
    'findAny' | 'visibleVersions' | 'findVersions'
  >;
  readonly checkRows: Pick<TrainingChecksRepository, 'ofTrainings'>;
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
  readonly history: Pick<History, 'all' | 'taskText'>;
  readonly tasks: Pick<TaskControl, 'get' | 'listTree'>;
  readonly access: Pick<AccessGate, 'tools' | 'chatModels'>;
  readonly registry: Pick<ToolRegistry, 'declaredMcpTools'>;
  /** The skills of the trained version for `agent_definition`. */
  readonly library: Pick<RecordLibrary, 'skills' | 'listVisible'>;
  readonly maskSecrets: (text: string) => string;
  readonly logger: Logger;
}

const ConversationArgsSchema = z.object({
  conversation: z
    .uuid()
    .describe(
      'The id of a past task (its conversation), as past_tasks lists it, or of a run of a check of this agent',
    ),
});

const DocumentArgsSchema = ConversationArgsSchema.extend({
  document: DocumentRefSchema.shape.id.describe(
    'The number of the document, as read_past_task lists it',
  ),
  ...PageArgsShape,
});

const PastTasksArgsSchema = z.object({
  profile: z
    .array(z.uuid())
    .default([])
    .describe(
      'The ids of the past tasks to build the behaviour profile of, as an earlier call lists them',
    ),
});

const NoArgsSchema = z.object({});

/** The conversations the arguments of a read may name, for its log. */
interface ReadArgs {
  readonly conversation?: string;
  readonly profile?: readonly string[];
}

/** A read's result and the counts its log names. */
interface ReadAnswer {
  readonly result: ToolRunResult;
  readonly counts?: Readonly<Record<string, number>>;
}

const NO_SUCH_PAST_TASK: ToolRunResult = refused('There is no such past task.');

/**
 * The trainer's reads of the trained agent. The agent is the training row's of the caller's tree; a past task given
 * by the model is
 * read only when it is one of that agent's past tasks the starter may see, or a run of a check he started. Reads give a stored result: the full
 * one under the call's id, a wrapper to the model when it is long; everything is masked; no user is named.
 */
export function createTrainerTools(deps: TrainerToolsDeps) {
  const logger = deps.logger.child({ service: 'agents.trainer-tools' });
  const { history, documentRows, maskSecrets } = deps;

  /** A read's answer: the value masked and stored whole, the model's text a wrapper past the stored threshold. */
  const storedAnswer = (callId: string, value: unknown) =>
    storedAnswerOf(deps, callId, value);

  /** A read tool: its call gets the training and is logged with its ids and the length of the answer. */
  function readTool<Args extends ReadArgs>(tool: {
    readonly name: string;
    readonly description: string;
    readonly argsSchema: z.ZodType<Args>;
    run(
      args: Args,
      trained: TrainedAgent,
      input: { readonly caller: ToolCaller; readonly callId: string },
    ): Promise<ReadAnswer>;
  }): OutsideAgentTool<Args> {
    return {
      name: tool.name,
      description: tool.description,
      argsSchema: tool.argsSchema,
      mode: 'outside',
      async execute({ args, caller, callId }) {
        const trained = await trainedAgent(deps, caller);
        if ('kind' in trained) return trained;

        const { training } = trained;

        const { result, counts } = await tool.run(args, trained, {
          caller,
          callId,
        });

        logger.info('trainer read', {
          ...counts,
          tool: tool.name,
          trainingId: training.id,
          agentId: training.agentId,
          callId,
          conversation: args.conversation ?? null,
          profile: args.profile ?? [],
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
   * The conversation the model named is a past task of the trained agent or a run of a check of it, for the starter of
   * the training.
   */
  async function readable(
    { ownerId }: ToolCaller,
    { training }: TrainedAgent,
    conversation: string,
  ): Promise<boolean> {
    const { checks } = await trainingHistory(deps, training.agentId, ownerId);

    const checked = checks.some(({ check }) =>
      check.tasks.some((task) =>
        task.answers.some((answer) => answer.runId === conversation),
      ),
    );

    return (
      checked ||
      (
        await pastTaskIds(deps, ownerId, training.agentId, {
          conversationId: conversation,
        })
      ).length > 0
    );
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
    description: `List up to ${PAST_TASKS_MAX} past tasks of the trained agent, newest first, and the older ones you name in profile: the conversation id, the date, the first phrase of the task, the criteria of its earlier check and the numbers of its run — how it ended, time, steps, model and tool calls, subagents, tokens, cost, errors by kind and how many times the user asked again after it. For the tasks in profile comes their behaviour: the sequence of calls of the run and of each subagent, with calls of one tool in a row as one step, how many there were and how many of them had different arguments; calls repeated with the same arguments and how many times, the largest tool results, the most called tools, errors by kind, the spend of each subagent and the most expensive model calls.`,
    argsSchema: PastTasksArgsSchema,
    async run({ profile }, { training }, { caller, callId }) {
      const [all, { checks }] = await Promise.all([
        pastTaskIds(deps, caller.ownerId, training.agentId),
        trainingHistory(deps, training.agentId, caller.ownerId),
      ]);

      const criteria = earlierCriteria(checks);

      const listed = await Promise.all(
        all
          .filter((id, index) => index < PAST_TASKS_MAX || profile.includes(id))
          .map(async (id) => {
            const past = await pastRunTree(deps, id);

            const [numbers, text, reAsks] = await Promise.all([
              profileOf(past),
              history.taskText(id),
              past.row.parentId === null
                ? []
                : reAsksOf(history, past.row.parentId, id),
            ]);

            return {
              past,
              profile: numbers,
              entry: {
                conversation: id,
                date: past.task.createdAt.toISOString(),
                task: firstPhrase(text),
                criteria: criteria.get(id) ?? null,
                numbers: RunNumbersSchema.parse({
                  ...numbers,
                  reAsks: reAsks.length,
                }),
              },
            };
          }),
      );

      const profiled = listed.filter(({ past }) =>
        profile.includes(past.conversation),
      );

      const calls = await Promise.all(
        profiled.map(({ past }) => profiledCalls(history, past)),
      );

      const behaviour =
        profiled.length === 0
          ? null
          : behaviourProfile(
              calls.flat(),
              profiled.map(({ past, profile: numbers }) => ({
                conversation: past.conversation,
                profile: numbers,
              })),
            );

      return {
        result: await storedAnswer(callId, {
          tasks: listed.map(({ entry }) => entry),
          behaviour,
        }),
        counts: { tasks: listed.length, profiled: profiled.length },
      };
    },
  });

  const readPastTask = readTool({
    name: READ_PAST_TASK_TOOL,
    description:
      "Read one past task of the trained agent, or one run of a check of it, by its conversation id: the task, the tool calls of the deep agent and its subagents with their outcomes, call IDs and procedure operation origins, the reports of the subagents, the short answer, the user's messages after the report, the documents of its notepad and the profile of the run — its numbers, the spend by model, by the run's agent and each subagent, and every model call with its cost.",
    argsSchema: ConversationArgsSchema,
    async run({ conversation }, trained, { caller, callId }) {
      if (!(await readable(caller, trained, conversation))) {
        return { result: NO_SUCH_PAST_TASK };
      }

      const past = await pastRunTree(deps, conversation);

      const [value, profile] = await Promise.all([
        readPastRun(deps, past),
        profileOf(past),
      ]);

      return {
        result: await storedAnswer(callId, {
          ...value,
          profile: { ...profile, reAsks: value.reAsks.length },
        }),
      };
    },
  });

  const readPastDocument = readTool({
    name: READ_PAST_DOCUMENT_TOOL,
    description:
      'Read a page of a document of a past task or of a run of a check by its conversation id and the document number: lines from offset (1 = first), at most limit lines and one page of a bounded size. The report of the run is its document marked report; a run without one has only its answer, as read_past_task gives it.',
    argsSchema: DocumentArgsSchema,
    async run(args, trained, { caller }) {
      const document = (await readable(caller, trained, args.conversation))
        ? await documentRows.findInNotepad(
            { runId: args.conversation },
            args.document,
          )
        : undefined;

      if (document === undefined) {
        return {
          result: refused(
            'There is no such document of a past task or of a run of a check.',
          ),
        };
      }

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

      if (records.length === 0) {
        return {
          result: {
            kind: 'done',
            outcome: 'empty',
            text: 'The agent has no memory records.',
          },
        };
      }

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
   * What the trainings of the agent the caller started did, the trainer's own included: the versions they proposed with
   * their hypotheses, contents, changes of skills against the version each was built on and activations, and their
   * checks with the criteria, the assessments and the numbers of every answer.
   */
  async function historyOf(
    agentId: string,
    ownerId: string,
    headers: readonly RecordHeader[],
  ) {
    const { trainings, checks } = await trainingHistory(deps, agentId, ownerId);

    const proposed = (
      await deps.agentRows.visibleVersions(agentId, ownerId)
    ).filter(({ trainingId }) => trainings.some(({ id }) => id === trainingId));

    const others = await deps.agentRows.findVersions([
      ...proposed.flatMap((version) => version.baseVersionId ?? []),
      ...checks.flatMap(({ check }) => checkVersionIds(check)),
    ]);

    const known = new Map(
      [...others, ...proposed].map((version) => [version.id, version]),
    );

    const contentOf = (id: string | null) =>
      id === null || !known.has(id)
        ? null
        : DeepAgentContentSchema.parse(known.get(id)!.content);

    const numberOf = (id: string | null) =>
      id === null ? null : (known.get(id)?.number ?? null);

    const skillRows = await deps.agentRows.findVersions(
      pinnedVersionIds([...known.keys()].flatMap((id) => contentOf(id) ?? [])),
    );

    const versions = proposed.map((version) => {
      const reader = { trainingId: version.trainingId!, ownerId, headers };
      const base = contentOf(version.baseVersionId);
      const content = contentOf(version.id)!;
      return {
        training: version.trainingId,
        version: version.number,
        basedOn: numberOf(version.baseVersionId),
        hypothesis: version.hypothesis,
        content,
        skills: skillChanges(
          base === null ? [] : versionSkills(base, skillRows, reader),
          versionSkills(content, skillRows, reader),
        ),
        activatedAt: trainings.flatMap(({ activations }) =>
          activations
            .filter(({ versionId }) => versionId === version.id)
            .map(({ activatedAt }) => activatedAt),
        ),
      };
    });

    return {
      versions,
      checks: checks.map(({ check, status }) => ({
        training: check.trainingId,
        startedAt: check.createdAt.toISOString(),
        status,
        versions: check.versions.map(numberOf),
        compareWith: numberOf(check.comparedVersionId),
        tasks: check.tasks.map((task) => ({
          conversation: task.pastConversationId,
          test: task.text,
          criteria: task.criteria,
          excluded: task.excluded,
          answers: task.answers.map((answer, place) => ({
            version: numberOf(checkVersionIds(check)[place]!),
            ...answer,
          })),
        })),
      })),
    };
  }

  const agentDefinition = readTool({
    name: AGENT_DEFINITION_TOOL,
    description:
      "Read the active version of the agent: its number, its content (prompts, subagents, servers, scripts, procedures, flags), the name, description and text of each of its skills, and the tools of its servers, with whether each only reads. With it comes the history of this user's trainings of the agent: the versions they proposed with the version each was built on, its hypothesis, content, attached, removed and drafted skills and activations; and their checks with the tasks, the criteria, the assessment and the numbers of every answer and the id of its run.",
    argsSchema: NoArgsSchema,
    async run(_args, { training, agent, content }, { caller, callId }) {
      const servers = [
        ...new Set([
          ...content.servers,
          ...content.subagents.flatMap((subagent) => subagent.servers),
        ]),
      ];

      // The version's skills at the versions it pins, as a run of the one who trains loads them.
      const [tools, visible] = await Promise.all([
        deps.registry.declaredMcpTools(servers),
        deps.library.listVisible(caller.ownerId),
      ]);

      const past = await historyOf(training.agentId, caller.ownerId, visible);

      const { kept: skills } = await pinnedSkills(
        deps.library,
        visible,
        content.skills,
        caller.ownerId,
      );

      return {
        result: await storedAnswer(callId, {
          platformRule: `${REPORT_PLATFORM_RULE} No version of the agent changes this: neither the presence nor the absence of the document is a reason to change the agent.`,
          version: agent.version,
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
          history: past,
        }),
        counts: { versions: past.versions.length, checks: past.checks.length },
      };
    },
  });

  const listModels = readTool({
    name: LIST_MODELS_TOOL,
    description:
      'List the chat models the user may use now, to pick a model for the agent or a subagent: the id to put in propose_version, prices in USD per million tokens (input, output, cache write, cache read, and higher prices above a long-context threshold), reasoning levels, vision, PDF input, context window, longest answer, whether it can call tools, and its description.',
    argsSchema: NoArgsSchema,
    async run(_args, _trained, { caller, callId }) {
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
    pastTasks,
    readPastTask,
    readPastDocument,
    agentMemory,
    agentDefinition,
  ];
}
