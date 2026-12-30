import type { Logger } from '@overture-os/common';
import {
  type ChildFinishedPayload,
  RecordNameSchema,
  ToolOutcomeSchema,
  type SettingsValue,
  TASK_TOOL,
  ToolFileIdsSchema,
  type FileSummary,
} from '@overture-os/contracts';
import type { StoredToolResult } from '@overture-os/db';
import type { StepEffects } from '@overture-os/runtime';
import { z } from 'zod';

import { descriptionLine } from '../start/chat-listing';
import type { CallState } from '../session/call-state';
import type { HistoryEntry } from '../session/history-entries';
import type { CallEnding } from '../session/call-records';
import type { History } from '../session/history';
import { AnswerFieldSchema } from '../session/sessions';
import {
  childTooDeep,
  startChild,
  type StartChildRequest,
} from '../tools/agents/start-child';
import { resultForModel } from '../tools/results/large-result';
import type {
  InCommitAgentTool,
  ToolCaller,
  ToolDeclaration,
} from '../tools/tool';
import { briefOfTask, type DeepAgentBrief } from '../start/brief';
import type { DeepAgent } from './deep-agent';
import { delegationTeam, subagentStart } from './deep-definition';
import {
  type AcceptedDelegation,
  type DelegationCall,
  type DelegationDecision,
  decideDelegations,
  itemText,
  resultTable,
  type SubagentEnd,
  subagentEnd,
  TASK_TABLE_MAX_CHARS,
  type TaskArgs,
} from './delegation-rules';

/** Field limits of the `task` tool contract. */
const ASSIGNMENT_MAX_LENGTH = 8_000;
const ITEM_MAX_LENGTH = 2_000;
const ANSWER_FIELDS_MAX = 10;

/** An item: its text, or its text with the files only its subagent gets (conversation-files KD-6). */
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
      'The items, one subagent each; the result is a table with a row per item. An item is its text, or { item, files } to give only its subagent those files',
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
 * The schema of `task` a session is offered (DC-6): without the list fields when the list form is off. A key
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
    'Give work to a subagent. It works in the background on its own and sees only what you give it; the call’s result is its last message.',
    'You are resumed when every subagent of your answer has finished, or at once when one fails or is stopped: then a subagent still running reports later as a message. Nothing is to be polled.',
    declaration.listDelegation
      ? 'Give description for one assignment, or instruction with items to run one subagent per item: that call’s result is a table with a row per item.'
      : 'Give description: the whole assignment.',
    'With answerFields the subagent answers with one JSON object of those fields.',
    'Subagents you may call (subagentType):',
    ...declaration.startable.map((line) => `- ${line}`),
  ].join('\n');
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
    form:
      description !== undefined
        ? 'single'
        : items !== undefined
          ? 'list'
          : null,
    items: items?.length ?? null,
    answerFields: answerFields?.length ?? null,
    files: files ?? null,
  };
}

/**
 * `task` as the registry holds it: its schema, description and log rule; a deep
 * agent sees it by its declaration — its subagents, and the fields its flags allow. Its
 * calls never run one by one — the tool step hands all `task` calls of an answer to `DeepAgent`, which checks
 * them together (`checkDelegations`) and starts their subagents as awaited children (`openDelegations`) — so
 * `execute` is never reached.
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

/** How a sent `task` call closes: its ending and the full result to store. */
export interface DelegationClosing {
  readonly call: CallState;
  readonly ending: CallEnding;
  readonly stored: StoredToolResult | undefined;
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
 * The one `task` entry of a subagent (C3): the brief of the deep agent's start, then the description or the
 * instruction with the item. `startChild` adds the rule of the answer when fields are named.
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
  if (form.kind === 'single')
    return [
      {
        description: form.description,
        body: form.description,
        files: form.files,
      },
    ];
  return form.items.map((item) => ({
    description: item.text,
    body: `${form.instruction}\n\nItem: ${item.text}`,
    files: item.files,
  }));
}

/** The ending of a single call: the answer, a long one stored; any other end as an error. */
function singleEnding(
  call: CallState,
  childTaskId: string,
  end: SubagentEnd,
  settings: SettingsValue<'tool_result_settings'>,
): DelegationClosing {
  if (end.answer === null) {
    return {
      call,
      ending: {
        outcome: ToolOutcomeSchema.enum.tool_error,
        resultText: end.line ?? '',
        childTaskId,
      },
      stored: undefined,
    };
  }
  const { text, stored } = resultForModel(
    call.callId,
    { value: end.answer, text: end.answer },
    settings,
  );
  return {
    call,
    ending: { outcome: 'success', resultText: text, childTaskId },
    stored,
  };
}

/** The ending of a list call: the table, the full one stored when it is cut. */
function listEnding(
  call: CallState,
  args: TaskArgs,
  ends: readonly SubagentEnd[],
): DelegationClosing {
  const items = (args.items ?? []).map(itemText);
  const table = resultTable({
    rows: ends.map((end, index) => ({ ...end, item: items[index] ?? '' })),
    answerFields: (args.answerFields ?? []).map((field) => field.name),
    callId: call.callId,
    maxChars: TASK_TABLE_MAX_CHARS,
  });
  return {
    call,
    ending: { outcome: 'success', resultText: table.text },
    stored: table.cut ? { value: table.full, text: table.full } : undefined,
  };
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
 * In the step's commit: each subagent an awaited child with its session and assignment, and the `tool_sent` of
 * each accepted call with its task ids. The step then ends with `wait`, and the runtime wakes the agent by the rule
 * of awaited children. `caller` is the step's own: a schedule's permission goes on to the subagents from it.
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
  const children = accepted.flatMap((delegation) =>
    partsOf(delegation).map(({ description, body, files }) => {
      const run = subagentStart(agent.run, delegation);
      if (run === null)
        throw new Error(
          `Subagent ${delegation.subagent} left the team of ${caller.agentId}`,
        );
      const request: StartChildRequest = {
        run,
        prompt: assignmentOf(brief, body),
        description,
        files,
        awaited: true,
        answerFields: delegation.answerFields,
        ...(delegation.call.origin.kind === 'procedure'
          ? { procedureReadOnly: true }
          : {}),
      };
      return { delegation, request };
    }),
  );
  const taskIds: string[] = [];
  for (const { delegation, request } of children) {
    const { callId } = delegation.call;
    const taskId = await startChild(
      { sessions: agent.sessions, maxDepth: agent.runtimeTools.maxDepth },
      { effects, caller, callId },
      request,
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
      versionId: request.run.version.id,
      version: agent.version.number,
      model: request.run.model,
      files: request.files?.map((file) => file.id) ?? [],
    });
  }

  let next = 0;
  const startedAt = new Date().toISOString();
  for (const delegation of accepted) {
    const count = partsOf(delegation).length;
    const callTasks = taskIds.slice(next, next + count);
    next += count;
    await agent.history.append(caller.agentId, [
      {
        kind: 'tool_sent',
        content: {
          callId: delegation.call.callId,
          startedAt,
          taskIds: callTasks,
        },
      },
    ]);
  }
}

/**
 * The endings of the sent `task` calls in the step after their start, outside any transaction: each subagent
 * by its `child_finished` of this step (`finished`, by child task id), one without it as still running.
 */
export async function delegationClosings(
  agent: DeepAgent,
  logger: Logger,
  calls: readonly CallState[],
  finished: ReadonlyMap<string, ChildFinishedPayload>,
): Promise<DelegationClosing[]> {
  const settings = await agent.promptBlocks.toolResultSettings();
  const { agentId, ownerId } = agent.caller;
  return calls.map((call) => {
    const taskIds = call.delegation?.taskIds ?? [];
    const ends = taskIds.map((taskId) => subagentEnd(finished.get(taskId)));
    const args = TaskArgsSchema.parse(call.args);
    for (const [index, taskId] of taskIds.entries()) {
      logger.info('task delegation closed', {
        agentId,
        ownerId,
        callId: call.callId,
        taskId,
        subagent: args.subagentType,
        status: ends[index]?.status ?? null,
        reason: finished.get(taskId)?.failure?.reason ?? null,
      });
    }
    const [childTaskId] = taskIds;
    const [end] = ends;
    const single =
      args.description !== undefined &&
      ends.length === 1 &&
      childTaskId !== undefined &&
      end !== undefined;
    return single
      ? singleEnding(call, childTaskId, end, settings)
      : listEnding(call, args, ends);
  });
}

/** In the step's commit: the call's `tool_result` and its stored result; `undefined` when the call was closed already. */
export async function closeWithResult(
  { callRecords, caller }: Pick<DeepAgent, 'callRecords' | 'caller'>,
  { call, ending, stored }: DelegationClosing,
): Promise<HistoryEntry | undefined> {
  const closed = await callRecords.close(caller, call, ending);
  if (closed !== undefined && stored !== undefined)
    await callRecords.storeResult(caller.agentId, call.callId, stored);
  return closed;
}
