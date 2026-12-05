import { HttpException } from '@nestjs/common';
import type { InCommitAgentTool } from '@overture-os/agents';
import type { Logger } from '@overture-os/common';
import {
  ApiErrorSchema,
  LIST_TASKS_TOOL,
  type ListTasksArgs,
  ListTasksArgsSchema,
  MANAGE_TASK_TOOL,
  type TaskToolArgs,
  TaskToolArgsSchema,
  TRACKER_LABELS_MAX,
  TrackerErrorCodeSchema,
  type TrackerTaskSummary,
  type TrackerTaskView,
  taskLine,
  type ToolRefusalReason,
} from '@overture-os/contracts';
import type { TrackerService } from './tracker.service';

// ---------- Descriptions ----------

/** Both descriptions tell the employee's tasks apart from the agent's own list of steps (Contract Definitions). */
const NOT_STEPS =
  "These are the employee's tasks, not your own list of steps: task_create, task_update, task_get and task_list keep the steps of your current work; a request to write down, show or change a task of the employee goes to list_tasks or manage_task.";

const LIST_DESCRIPTION = [
  'List the employee\'s tasks in the Overture OS tracker "Tasks": id, title, status, priority, due date, labels, parent task and subtasks done.',
  'Without status the list holds only open tasks; pass done, cancelled or all only when the employee asks about them.',
  'Take the id for manage_task from this list.',
  NOT_STEPS,
].join('\n');

const MANAGE_DESCRIPTION = [
  'Create, change or comment on a task of the employee in the Overture OS tracker "Tasks". It is done at once, without a confirmation: call it only when the employee asks for it in their message.',
  'It is not the tracker of an MCP server: tools of an external tracker are other tools.',
  'To report on your own work in a conversation opened for a task, use tracker_report, not this tool.',
  'create takes a title, a description and a parentId; set priority, due date and labels of the new task with a change and the id from the result.',
  'change: pass taskId and only the fields that change; addLabels and removeLabels keep the other labels.',
  "A due date is YYYY-MM-DD, counted from today's date in the context of this turn.",
  NOT_STEPS,
  'The result starts with "Task <id>: <title>"; tell the employee the task by its title.',
].join('\n');

// ---------- Text ----------

const NOT_FOUND_TEXT =
  "there is no task with this id among the employee's tasks";

function taskText(task: TrackerTaskSummary): string {
  return [
    `- id: ${task.id}`,
    `  title: ${task.title}`,
    `  status: ${task.status}`,
    `  priority: ${task.priority}`,
    `  due: ${task.dueDate ?? 'none'}`,
    `  labels: ${task.labels.length === 0 ? 'none' : task.labels.join(', ')}`,
    `  parent: ${task.parent === null ? 'none' : `${task.parent.id} ${task.parent.title}`}`,
    `  subtasks done: ${task.subtaskCounts.done} of ${task.subtaskCounts.total}`,
  ].join('\n');
}

/** The task's labels after a change (KD-2): the saved ones without the removed, then the added that are new. */
function mergedLabels(
  saved: readonly string[],
  add: readonly string[],
  remove: readonly string[],
): string[] {
  const kept = saved.filter((label) => !remove.includes(label));
  return [...new Set([...kept, ...add])];
}

// ---------- Refusals ----------

type Refused = {
  readonly kind: 'refused';
  readonly reason: ToolRefusalReason;
  readonly text: string;
};

const refused = (text: string): Refused => ({
  kind: 'refused',
  reason: 'invalid_arguments',
  text,
});

/**
 * The refusal of a service error (KD-3, «Отказы manage_task»): a missing, foreign and malformed id answer with one
 * text, so the chat learns nothing of another employee's tasks. Anything else is thrown on.
 */
function refusalOf(error: unknown, args: TaskToolArgs): Refused {
  if (!(error instanceof HttpException)) throw error;
  const code = TrackerErrorCodeSchema.parse(
    ApiErrorSchema.parse(error.getResponse()).errorCode,
  );
  const field = args.action === 'create' ? 'parentId' : 'taskId';
  switch (code) {
    case 'TRACKER_TASK_NOT_FOUND':
      return refused(`${field}: ${NOT_FOUND_TEXT}`);
    case 'TRACKER_NESTED_SUBTASK':
      return refused(
        'parentId: this task is itself a subtask, and subtasks have one level; pass its top-level task or no parent',
      );
    case 'TRACKER_NO_CONVERSATION':
    case 'VALIDATION_FAILED':
      throw error;
  }
}

// ---------- Tools ----------

export interface TrackerChatToolsOptions {
  readonly tracker: Pick<
    TrackerService,
    'list' | 'get' | 'create' | 'update' | 'comment'
  >;
  readonly logger: Logger;
}

/**
 * `list_tasks` and `manage_task` of the main chat (tracker-chat design-core.md, KD-1 – KD-3): built-in, `rootOnly` and
 * `in_commit`, so the task's rows commit with the call's result and the step. Each is a thin adapter over
 * `TrackerService`, the methods the tracker's routes call, for `caller.ownerId` only. The log names the employee, the
 * agent, the conversation, the call, the action, the task, the outcome and the reason; never a title, a description,
 * a label or a comment.
 */
export function createTrackerChatTools(options: TrackerChatToolsOptions) {
  const { tracker } = options;
  const logger = options.logger.child({ service: 'tracker.chat_tools' });

  function logOutcome(
    input: {
      readonly caller: { ownerId: string; agentId: string; rootId: string };
      readonly callId: string;
    },
    tool: string,
    fields: {
      readonly action?: string;
      readonly taskId?: string | null;
      readonly outcome: string;
      readonly reason?: string;
    },
  ): void {
    logger.info('tracker tool call', {
      ownerId: input.caller.ownerId,
      agentId: input.caller.agentId,
      conversationId: input.caller.rootId,
      callId: input.callId,
      tool,
      action: fields.action ?? null,
      taskId: fields.taskId ?? null,
      outcome: fields.outcome,
      reason: fields.reason ?? null,
    });
  }

  const listTasks: InCommitAgentTool<ListTasksArgs, string> = {
    name: LIST_TASKS_TOOL,
    readOnly: true,
    description: LIST_DESCRIPTION,
    argsSchema: ListTasksArgsSchema,
    mode: 'in_commit',
    rootOnly: true,
    loggedArgs: ({ status, label }) => ({
      status,
      label: label !== undefined,
    }),
    async prepare({ args, caller }) {
      const { tasks } = await tracker.list(caller.ownerId, {
        ...args,
        sort: 'updated',
      });
      return tasks.length === 0
        ? 'Tasks: none'
        : `Tasks (${tasks.length}):\n${tasks.map(taskText).join('\n')}`;
    },
    async execute(input) {
      if (input.prepared === undefined)
        throw new Error(
          `${LIST_TASKS_TOOL} of agent ${input.caller.agentId} runs without its prepare`,
        );
      logOutcome(input, LIST_TASKS_TOOL, { outcome: 'success' });
      return { kind: 'done', outcome: 'success', text: input.prepared };
    },
  };

  /**
   * The patch of a change: the named fields, the labels merged into the saved ones (KD-2). Merged labels past the
   * limit are refused on `addLabels`.
   */
  async function change(
    taskId: string,
    ownerId: string,
    args: TaskToolArgs,
  ): Promise<TrackerTaskView | Refused> {
    const { title, description, status, priority, dueDate } = args;
    const touchesLabels =
      args.addLabels !== undefined || args.removeLabels !== undefined;
    const labels = touchesLabels
      ? mergedLabels(
          (await tracker.get(taskId, ownerId)).labels,
          args.addLabels ?? [],
          args.removeLabels ?? [],
        )
      : undefined;
    if (labels !== undefined && labels.length > TRACKER_LABELS_MAX)
      return refused(
        `addLabels: a task has at most ${TRACKER_LABELS_MAX} labels`,
      );
    return tracker.update(taskId, ownerId, {
      title,
      description,
      status,
      priority,
      dueDate,
      labels,
    });
  }

  /** Runs the action through the service; the result's first line names the task, the second what was done. */
  async function act(
    args: TaskToolArgs,
    ownerId: string,
  ): Promise<(TrackerTaskView & { done: string }) | Refused> {
    if (args.action === 'create') {
      if (args.title === undefined)
        throw new Error('create arguments passed the schema without a title');
      const view = await tracker.create(ownerId, {
        title: args.title,
        description: args.description ?? '',
        ...(args.parentId === undefined ? {} : { parentId: args.parentId }),
      });
      return { ...view, done: 'Created' };
    }
    const { taskId } = args;
    if (taskId === undefined)
      throw new Error(
        `${args.action} arguments passed the schema without taskId`,
      );
    if (args.action === 'change') {
      const changed = await change(taskId, ownerId, args);
      return 'kind' in changed ? changed : { ...changed, done: 'Changed' };
    }
    if (args.comment === undefined)
      throw new Error('comment arguments passed the schema without a comment');
    const view = await tracker.comment(taskId, ownerId, {
      text: args.comment,
      forward: false,
    });
    return { ...view, done: 'Comment added' };
  }

  const manageTask: InCommitAgentTool<TaskToolArgs> = {
    name: MANAGE_TASK_TOOL,
    description: MANAGE_DESCRIPTION,
    argsSchema: TaskToolArgsSchema,
    mode: 'in_commit',
    rootOnly: true,
    // AC-06.2: a schedule's run changes no task; the tools step refuses its call `unattended` before `execute`.
    attendedOnly: true,
    // Titles, descriptions, labels and comments are the employee's text: only what names the call goes to the log.
    loggedArgs: (args) => ({
      action: args.action,
      taskId: args.taskId,
      parentId: args.parentId,
      status: args.status,
      priority: args.priority,
      dueDate: args.dueDate,
      addLabels: args.addLabels?.length,
      removeLabels: args.removeLabels?.length,
    }),
    async execute(input) {
      const { args, caller } = input;
      const result = await act(args, caller.ownerId).catch((error: unknown) =>
        refusalOf(error, args),
      );
      if ('kind' in result) {
        logOutcome(input, MANAGE_TASK_TOOL, {
          action: args.action,
          taskId: args.taskId ?? null,
          outcome: 'refused',
          reason: result.reason,
        });
        return result;
      }
      logOutcome(input, MANAGE_TASK_TOOL, {
        action: args.action,
        taskId: result.id,
        outcome: 'success',
      });
      return {
        kind: 'done',
        outcome: 'success',
        text: [
          taskLine(result),
          `${result.done}. Status: ${result.status}.`,
        ].join('\n'),
      };
    },
  };

  return [listTasks, manageTask] as const;
}
