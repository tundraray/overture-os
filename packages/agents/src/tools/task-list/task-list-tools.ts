import type { ConversationTasksRepository, SessionTask } from '@overture-os/db';
import type { Logger } from '@overture-os/common';
import { SessionTaskStatusSchema } from '@overture-os/contracts';
import { z } from 'zod';

import { descriptionLine } from '../../start/chat-listing';
import {
  taskLine,
  decideTaskChange,
  TASK_DELETED,
  type TaskChangeCall,
  type TaskCreateArgs,
  type TaskUpdateArgs,
} from './task-list-rules';
import type { InCommitAgentTool, ToolCaller, ToolRunResult } from '../tool';

export const TASK_CREATE_TOOL = 'task_create';
const TASK_UPDATE_TOOL = 'task_update';
const TASK_GET_TOOL = 'task_get';
const TASK_LIST_TOOL = 'task_list';

/** The four task-list tools every agent declares (design-task-list.md KD-2). */
export const TASK_LIST_TOOLS = [
  TASK_CREATE_TOOL,
  TASK_UPDATE_TOOL,
  TASK_GET_TOOL,
  TASK_LIST_TOOL,
] as const;

/** Field limits of the tools contract. */
const SUBJECT_MAX_LENGTH = 200;
const DESCRIPTION_MAX_LENGTH = 4000;
const PROGRESS_LABEL_MAX_LENGTH = 200;

/**
 * A one-line field: collapsed to one line before its length is checked, so a text copied from a tool result
 * cannot fake task lines in the compaction summary (Security Considerations).
 */
function oneLine(max: number) {
  return z.string().overwrite(descriptionLine).min(1).max(max);
}

const taskNumber = z.number().int().positive();

const TaskCreateArgsSchema = z.object({
  subject: oneLine(SUBJECT_MAX_LENGTH).describe(
    'A short title that names the action, e.g. "Collect the sales for last week"',
  ),
  description: z
    .string()
    .trim()
    .min(1)
    .max(DESCRIPTION_MAX_LENGTH)
    .describe(
      'The work in full: what to do and which result means it is finished',
    ),
  progressLabel: oneLine(PROGRESS_LABEL_MAX_LENGTH)
    .optional()
    .describe(
      'The title as an ongoing action, shown to the employee while the task is in progress, e.g. "Collecting the sales for last week"',
    ),
}) satisfies z.ZodType<TaskCreateArgs>;

const TaskUpdateArgsSchema = z.object({
  taskId: taskNumber.describe('The task number from task_create or task_list'),
  status: z
    .enum([...SessionTaskStatusSchema.options, TASK_DELETED])
    .optional()
    .describe(
      'pending, in_progress or completed; deleted removes the task from the list',
    ),
  subject: oneLine(SUBJECT_MAX_LENGTH)
    .optional()
    .describe('The replacement title'),
  description: z
    .string()
    .trim()
    .min(1)
    .max(DESCRIPTION_MAX_LENGTH)
    .optional()
    .describe('The replacement description'),
  progressLabel: oneLine(PROGRESS_LABEL_MAX_LENGTH)
    .optional()
    .describe('The replacement ongoing-action phrase'),
}) satisfies z.ZodType<TaskUpdateArgs>;
type TaskCreateInput = z.infer<typeof TaskCreateArgsSchema>;
type TaskUpdateInput = z.infer<typeof TaskUpdateArgsSchema>;

const TaskGetArgsSchema = z.object({
  taskId: taskNumber.describe('The task number from task_create or task_list'),
});
type TaskGetInput = z.infer<typeof TaskGetArgsSchema>;
const TaskListArgsSchema = z.object({});
type TaskListInput = z.infer<typeof TaskListArgsSchema>;

const CREATE_DESCRIPTION = [
  'Put a new item on your task list. It gets the next free number and the status pending;',
  'the employee sees the list in the Tasks tab of your session.',
  'A list pays off for work with three or more steps, for several requests the employee listed, and for long jobs;',
  'a single quick action needs none. Work through the items one at a time.',
].join(' ');

const UPDATE_DESCRIPTION = [
  'Move a task along or correct it; fields you leave out keep their values.',
  'Switch a task to in_progress at the moment you begin it, and to completed as soon as its work is finished.',
  'Completed means the work is really done: if it failed or something remains, leave the task in_progress',
  'or add a new task for the rest. Set deleted to drop a task that is no longer needed.',
].join(' ');

const GET_DESCRIPTION =
  'Show one task with all its fields: title, status, the ongoing-action phrase and the full description. Use it to recall what a task requires before you work on it.';

const LIST_DESCRIPTION =
  'Show the whole task list, one line per task: number, status and title, no descriptions. Look at it after finishing a task to pick the next one.';

/**
 * The trainer's own rule over its fixed pool (design-task-list.md «Список тренера»), checked before the list's
 * rules: its model creates and deletes no task, and the tasks with these numbers — and any above them, which code
 * added (create-and-test design-trainer-dialog.md, KD-7) — are moved by code only. `true` — the call breaks it.
 */
function breaksFixedList(
  call: TaskChangeCall,
  fixed: readonly number[],
): boolean {
  if (call.tool === 'create') return true;
  const { args } = call;
  return (
    args.status === TASK_DELETED ||
    fixed.includes(args.taskId) ||
    args.taskId > Math.max(...fixed)
  );
}

/** The fields of `task_update` the log may name. */
const UPDATE_FIELDS = new Set(Object.keys(TaskUpdateArgsSchema.shape));

/** Statuses only out of arguments the model wrote, before they were checked: anything else is dropped. */
function statusOf(value: unknown): string | undefined {
  const parsed = TaskUpdateArgsSchema.shape.status.safeParse(value);
  return parsed.success ? parsed.data : undefined;
}

/** The log fields of a call: the caller's ids and the call id, never a task's texts (Contract, log). */
function idsOf(caller: ToolCaller, callId: string): Record<string, unknown> {
  return {
    agentId: caller.agentId,
    rootId: caller.rootId,
    ownerId: caller.ownerId,
    callId,
  };
}

/** The task whole, as `task_get` answers: number, title, status, present continuous form, description. */
function taskDetails(task: SessionTask): string {
  return [
    `Task ${task.number}: ${task.subject}`,
    `Status: ${task.status}`,
    ...(task.progressLabel === null
      ? []
      : [`Progress label: ${task.progressLabel}`]),
    'Description:',
    task.description,
  ].join('\n');
}

/**
 * The four task tools (design-task-list.md KD-1 – KD-3, Contract). Each runs in the step's commit: the list and the
 * session's counter are read in that transaction, the rules decide, and the change is written with the call's
 * `tool_result`, so a replayed step never writes a task twice (DC-3). The session is the caller's own — its id
 * comes from the call's context, never from the arguments. The log names the numbers, statuses and field names
 * only; `loggedArgs` likewise.
 */
export function createTaskListTools(deps: {
  readonly sessionTaskRows: ConversationTasksRepository;
  readonly logger: Logger;
}): [
  InCommitAgentTool<TaskCreateInput>,
  InCommitAgentTool<TaskUpdateInput>,
  InCommitAgentTool<TaskGetInput>,
  InCommitAgentTool<TaskListInput>,
] {
  const logger = deps.logger.child({ service: 'agents.session-tasks' });
  const { sessionTaskRows } = deps;

  async function change(
    call: TaskChangeCall,
    input: { readonly caller: ToolCaller; readonly callId: string },
  ): Promise<ToolRunResult> {
    const ids = idsOf(input.caller, input.callId);
    const { fixedTasks } = input.caller;
    if (fixedTasks !== null && breaksFixedList(call, fixedTasks)) {
      logger.info('task call refused', {
        ...ids,
        tool: call.tool,
        rule: 'fixed_list',
      });
      return {
        kind: 'refused',
        reason: 'invalid_arguments',
        text: `Your task list is fixed: no task is created or deleted, and tasks ${fixedTasks.join(', ')} are moved by the platform only.`,
      };
    }
    const state = await sessionTaskRows.read(input.caller.agentId);
    const decision = decideTaskChange(state, call);
    if (decision.kind === 'refused') {
      logger.info('task call refused', {
        ...ids,
        tool: call.tool,
        field: decision.field,
        rule: decision.rule,
      });
      return {
        kind: 'refused',
        reason: 'invalid_arguments',
        text: decision.text,
      };
    }
    await sessionTaskRows.write(input.caller.agentId, decision);
    logger.info(`task ${decision.event.action}`, {
      ...ids,
      ...decision.event,
      tasks:
        state.tasks.length +
        (decision.event.action === 'created' ? 1 : 0) -
        decision.deleted.length,
    });
    return { kind: 'done', outcome: 'success', text: decision.text };
  }

  const create: InCommitAgentTool<TaskCreateInput> = {
    name: TASK_CREATE_TOOL,
    description: CREATE_DESCRIPTION,
    argsSchema: TaskCreateArgsSchema,
    mode: 'in_commit',
    loggedArgs: (args) => ({
      fields: Object.keys(args).filter(
        (key) => key in TaskCreateArgsSchema.shape,
      ),
    }),
    execute: ({ args, caller, callId }) =>
      change({ tool: 'create', args }, { caller, callId }),
  };

  const update: InCommitAgentTool<TaskUpdateInput> = {
    name: TASK_UPDATE_TOOL,
    description: UPDATE_DESCRIPTION,
    argsSchema: TaskUpdateArgsSchema,
    mode: 'in_commit',
    loggedArgs: (args) => ({
      taskId: typeof args.taskId === 'number' ? args.taskId : null,
      status: statusOf(args.status) ?? null,
      fields: Object.keys(args).filter((key) => UPDATE_FIELDS.has(key)),
    }),
    execute: ({ args, caller, callId }) =>
      change({ tool: 'update', args }, { caller, callId }),
  };

  const get: InCommitAgentTool<TaskGetInput> = {
    name: TASK_GET_TOOL,
    readOnly: true,
    description: GET_DESCRIPTION,
    argsSchema: TaskGetArgsSchema,
    mode: 'in_commit',
    loggedArgs: (args) => ({
      taskId: typeof args.taskId === 'number' ? args.taskId : null,
    }),
    async execute({ args, caller, callId }) {
      const tasks = await sessionTaskRows.list(caller.agentId);
      const task = tasks.find((candidate) => candidate.number === args.taskId);
      logger.info('task read', {
        ...idsOf(caller, callId),
        number: args.taskId,
        found: task !== undefined,
      });
      return task === undefined
        ? {
            kind: 'done',
            outcome: 'empty',
            text: `There is no task ${args.taskId}`,
          }
        : { kind: 'done', outcome: 'success', text: taskDetails(task) };
    },
  };

  const list: InCommitAgentTool<TaskListInput> = {
    name: TASK_LIST_TOOL,
    readOnly: true,
    description: LIST_DESCRIPTION,
    argsSchema: TaskListArgsSchema,
    mode: 'in_commit',
    loggedArgs: () => ({}),
    async execute({ caller, callId }) {
      const tasks = await sessionTaskRows.list(caller.agentId);
      logger.info('task list read', {
        ...idsOf(caller, callId),
        tasks: tasks.length,
      });
      return tasks.length === 0
        ? { kind: 'done', outcome: 'empty', text: 'No tasks' }
        : {
            kind: 'done',
            outcome: 'success',
            text: tasks.map(taskLine).join('\n'),
          };
    },
  };

  return [create, update, get, list];
}
