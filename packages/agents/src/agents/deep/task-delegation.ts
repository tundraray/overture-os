import { z } from 'zod';

import type { Logger } from '@overture-os/common';
import {
  RecordNameSchema,
  TASK_TOOL,
  ToolFileIdsSchema,
  ToolOutcomeSchema,
  type FileSummary,
} from '@overture-os/contracts';
import type { StepEffects } from '@overture-os/runtime';

import { AnswerFieldSchema, type History } from '../../session';
import {
  briefOfTask,
  delegationTeam,
  descriptionLine,
  subagentStart,
  type DeepAgentBrief,
} from '../../start';
import {
  childTooDeep,
  startChild,
  type InCommitAgentTool,
  type ToolCaller,
  type ToolDeclaration,
} from '../../tools';

import type { DeepAgent } from './deep-agent';
import {
  decideDelegations,
  type AcceptedDelegation,
  type DelegationCall,
  type DelegationDecision,
  type TaskArgs,
} from './delegation-rules';

/** Field limits of the `task` tool contract. */
const ASSIGNMENT_MAX_LENGTH = 8000;
const ITEM_MAX_LENGTH = 2000;
const ANSWER_FIELDS_MAX = 10;

/** An item: its text, or its text with the files only its subagent gets. */
const TaskItemSchema = z.union([
  z.string().trim().min(1).max(ITEM_MAX_LENGTH),
  z.strictObject({
    item: z.string().trim().min(1).max(ITEM_MAX_LENGTH),
    files: ToolFileIdsSchema.describe(
      'Ids of your files only this item’s subagent gets',
    ),
  }),
]);

/** The arguments of `task` with every field; a session gets the fields its flags allow (`taskArgsSchema`). */
const TaskArgsSchema = z.strictObject({
  subagentType: RecordNameSchema.describe(
    'The name of the subagent, as the list below gives it; any other name starts general-purpose under that name',
  ),
  description: z
    .string()
    .trim()
    .min(1)
    .max(ASSIGNMENT_MAX_LENGTH)
    .optional()
    .describe('One assignment: everything the subagent needs to do the work'),
  instruction: z
    .string()
    .trim()
    .min(1)
    .max(ASSIGNMENT_MAX_LENGTH)
    .optional()
    .describe(
      'What to do for each item of items; give it with items instead of description',
    ),
  items: z
    .array(TaskItemSchema)
    .optional()
    .describe(
      'The items, one subagent each. An item is its text, or { item, files } to give only its subagent those files',
    ),
  answerFields: z
    .array(AnswerFieldSchema)
    .max(ANSWER_FIELDS_MAX)
    .optional()
    .describe(
      'The fields of the answer: the subagent then answers with one JSON object of them',
    ),
  files: ToolFileIdsSchema.optional().describe(
    'Ids of your files every subagent of the call gets with its assignment, as the lines about the files name them; a subagent sees no other file of yours',
  ),
}) satisfies z.ZodType<TaskArgs>;

/**
 * The schema of `task` a session is offered: without the list fields when the list form is off. A key
 * outside it is refused, as any extra key is.
 */
function taskArgsSchema(
  declaration: Pick<ToolDeclaration, 'listDelegation'>,
): z.ZodType<TaskArgs> {
  return declaration.listDelegation
    ? TaskArgsSchema
    : TaskArgsSchema.omit({ instruction: true, items: true });
}

/** The description of `task` (the `task` tool contract): the forms, then the subagents with their limits. */
function describeTask(
  declaration: Pick<ToolDeclaration, 'listDelegation' | 'startable'>,
): string {
  return [
    'Give work to a subagent. It works on its own and sees only what you give it; its report is its last message.',
    'The call starts the work in the background and returns the ids of the subagents at once. Their reports come to you as messages: together when every subagent of your answer has finished, or earlier when one fails or is stopped or you get another message. Never wait for a report with a call and never check on a subagent.',
    declaration.listDelegation
      ? 'Give description for one assignment, or instruction with items to run one subagent per item: their reports come as a table with a row per item.'
      : 'Give description: the whole assignment.',
    'With answerFields the subagent answers with one JSON object of those fields.',
    'Subagents you may call (subagentType):',
    ...declaration.startable.map((line) => `- ${line}`),
  ].join('\n');
}

/** Which shape of `task` the call takes; null — neither. */
function taskForm(
  description: TaskArgs['description'],
  items: TaskArgs['items'],
): 'single' | 'list' | null {
  if (description !== undefined) return 'single';

  return items === undefined ? null : 'list';
}

/** The fields of a call the log may name: never the assignment, the instruction, the items or the fields' texts. */
function loggedTaskArgs({
  subagentType,
  description,
  items,
  answerFields,
  files,
}: TaskArgs): Record<string, unknown> {
  return {
    subagentType: descriptionLine(subagentType).slice(0, 80),
    form: taskForm(description, items),
    items: items?.length ?? null,
    answerFields: answerFields?.length ?? null,
    files: files ?? null,
  };
}

/**
 * `task` as the registry holds it: its schema, description and log rule; a deep agent sees it by its declaration — its
 * subagents, and the fields its flags allow. Its calls never run one by one — the tool step hands all `task` calls of
 * an answer to `DeepAgent`, which checks them together (`checkDelegations`) and starts their subagents as one
 * group of children (`openDelegations`) — so `execute` is never reached.
 */
export function createTaskTool(): InCommitAgentTool<TaskArgs> {
  return {
    name: TASK_TOOL,
    description: describeTask({
      listDelegation: true,
      startable: [],
    }),
    argsSchema: TaskArgsSchema,
    mode: 'in_commit',
    describe: (declaration) => ({
      description: describeTask(declaration),
      argsSchema: taskArgsSchema(declaration),
    }),
    loggedArgs: loggedTaskArgs,
    async execute({ caller, callId }) {
      throw new Error(
        `task call ${callId} of agent ${caller.agentId} runs through the tool step, never alone`,
      );
    },
  };
}

/** The brief of a deep agent `start_deep_agent` started: its first entry; `null` for any other task. */
async function briefOf(
  history: History,
  agentId: string,
): Promise<DeepAgentBrief | null> {
  const [first] = await history.through(agentId, 1);
  return first?.kind === 'task' ? briefOfTask(first.content.text) : null;
}

/**
 * The one `task` entry of a subagent: the brief of the deep agent's start, then the description or the instruction with
 * the item. `startChild` adds the rule of the answer when fields are named.
 */
function assignmentOf(brief: DeepAgentBrief | null, body: string): string {
  const briefLines =
    brief === null
      ? []
      : [
          [
            `Question: ${brief.question}`,
            ...(brief.boundaries === ''
              ? []
              : [`Boundaries: ${brief.boundaries}`]),
            ...(brief.result === '' ? [] : [`Result: ${brief.result}`]),
          ].join('\n'),
        ];

  return [...briefLines, body].join('\n\n');
}

/** The subagents of an accepted call: the session description, the assignment body and the files of each. */
function partsOf(accepted: AcceptedDelegation): {
  description: string;
  body: string;
  files: readonly FileSummary[];
}[] {
  const { form } = accepted;
  if (form.kind === 'single') {
    return [
      {
        description: form.description,
        body: form.description,
        files: form.files,
      },
    ];
  }

  return form.items.map((item) => ({
    description: item.text,
    body: `${form.instruction}\n\nItem: ${item.text}`,
    files: item.files,
  }));
}

/** What the model reads of an accepted call: who works on it and how the reports come. */
function startedText(
  { form, name }: AcceptedDelegation,
  taskIds: readonly string[],
): string {
  const ids = taskIds.join(', ');

  const started =
    form.kind === 'single'
      ? `Subagent "${name}" started in the background, agentId ${ids}. Its report will come to you as a message.`
      : `Started ${taskIds.length} subagents "${name}" in the background, one per item, agentIds in the order of the items: ${ids}. Their reports will come to you as a message with a table.`;

  return `${started} Do not make a report up and do not give the same work to anyone again.`;
}

/** Checks the `task` calls of one answer together, outside any transaction. */
export async function checkDelegations(
  agent: DeepAgent,
  calls: readonly DelegationCall[],
): Promise<DelegationDecision> {
  const { agentId, depth } = agent.caller;
  const runs = await agent.messageRows.singleTaskRuns(agentId, TASK_TOOL);

  const namesFiles = calls.some(
    ({ args }) =>
      (args.files ?? []).length > 0 ||
      (args.items ?? []).some((item) => typeof item !== 'string'),
  );

  return decideDelegations({
    calls,
    team: delegationTeam(agent.version.content),
    singleRuns: new Map(runs.map((row) => [row.subagent, row.runs])),
    childTooDeep: childTooDeep(depth, agent.runtimeTools.maxDepth),
    visibleFiles: namesFiles ? await agent.files.ofAgent(agentId) : [],
  });
}

/**
 * In the step's commit: each subagent a child of the commit's group with its session and assignment, and the
 * `tool_sent` of each accepted call with its task ids. The model's call closes at once, and its subagents' reports come
 * as messages; an operation's of a procedure stays open until its subagent ends. `caller` is the step's own: a task's permission goes on to the subagents from it.
 */
export async function openDelegations(
  agent: DeepAgent,
  {
    effects,
    caller,
    accepted,
    logger,
  }: {
    readonly effects: StepEffects;
    readonly caller: ToolCaller;
    readonly accepted: readonly AcceptedDelegation[];
    readonly logger: Logger;
  },
): Promise<void> {
  const brief = await briefOf(agent.history, caller.agentId);
  const startedAt = new Date().toISOString();

  for (const delegation of accepted) {
    const { callId, origin } = delegation.call;
    const run = subagentStart(agent.run, delegation);
    if (run === null) {
      throw new Error(
        `Subagent ${delegation.subagent} left the team of ${caller.agentId}`,
      );
    }

    const taskIds: string[] = [];

    for (const { description, body, files } of partsOf(delegation)) {
      const taskId = await startChild(
        { sessions: agent.sessions, maxDepth: agent.runtimeTools.maxDepth },
        { effects, caller, callId },
        {
          run,
          prompt: assignmentOf(brief, body),
          description,
          files,
          awaited: true,
          answerFields: delegation.answerFields,
          ...(origin.kind === 'procedure' ? { procedureReadOnly: true } : {}),
        },
      );

      taskIds.push(taskId);

      logger.info('task delegation started', {
        agentId: caller.agentId,
        rootId: caller.rootId,
        ownerId: caller.ownerId,
        callId,
        taskId,
        subagent: delegation.subagent,
        name: delegation.name,
        versionId: run.version.id,
        version: agent.version.number,
        model: run.model,
        files: files.map((file) => file.id),
      });
    }

    await agent.history.append(caller.agentId, [
      { kind: 'tool_sent', content: { callId, startedAt, taskIds } },
    ]);

    if (origin.kind === 'procedure') continue;

    await agent.callRecords.close(caller, delegation.call, {
      outcome: ToolOutcomeSchema.enum.success,
      resultText: startedText(delegation, taskIds),
      ...(delegation.form.kind === 'single' ? { childTaskId: taskIds[0] } : {}),
    });
  }
}
