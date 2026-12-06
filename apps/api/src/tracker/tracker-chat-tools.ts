import { HttpException } from '@nestjs/common';
import {
  AgentsError,
  type InCommitAgentTool,
  type RecordHeader,
} from '@overture-os/agents';
import type { Logger } from '@overture-os/common';
import {
  AGENTS_TOOL_CONFIRMATION,
  ApiErrorSchema,
  CHAT_BUILTIN_KEY,
  type Language,
  LIST_TASKS_TOOL,
  type ListTasksArgs,
  ListTasksArgsSchema,
  MANAGE_TASK_TOOL,
  type TaskConfirmationContent,
  type TaskDone,
  taskDoneLine,
  type TaskToolArgs,
  TaskToolArgsSchema,
  TRACKER_LABELS_MAX,
  TrackerErrorCodeSchema,
  type TrackerTaskSummary,
  type TrackerTaskView,
  taskLine,
  type ToolRefusalReason,
  TRAINER_BUILTIN_KEY,
} from '@overture-os/contracts';
import type { Db } from '@overture-os/db';
import { inSavepoint } from '@overture-os/runtime';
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
  'Create, change, comment on, delete or delegate a task of the employee in the Overture OS tracker "Tasks". Call it only when the employee asks for it in their message.',
  'create, change and comment are done at once, without a confirmation. delete and delegate first ask the employee on a confirmation card and run only when they confirm.',
  'It is not the tracker of an MCP server: tools of an external tracker are other tools.',
  'create takes a title, a description and a parentId; set priority, due date and labels of the new task with a change and the id from the result.',
  'change: pass taskId and only the fields that change; addLabels and removeLabels keep the other labels.',
  'comment: the comment also goes to the agent working on the task; pass forward: false only when the employee says not to send it to the agent.',
  'delete removes the task with its subtasks. delegate starts an agent on the task in a new conversation: take agentId from list_records, and leave it out when the employee names no agent, which gives the task to the chat agent.',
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

/** What the tool reads of its caller: the employee, the call's conversation and the records he may choose. */
type Caller = {
  readonly ownerId: string;
  readonly rootId: string;
  readonly listed: readonly RecordHeader[];
};

// ---------- Refusals ----------

type Refused = {
  readonly kind: 'refused';
  readonly reason: ToolRefusalReason;
  readonly text: string;
};

const refused = (
  text: string,
  reason: ToolRefusalReason = 'invalid_arguments',
): Refused => ({ kind: 'refused', reason, text });

const AGENT_NOT_VISIBLE_TEXT =
  'agentId: there is no such agent among the agents the employee can choose in the chat';

/** The errorCode of an API error's body; undefined for anything else. */
function errorCodeOf(error: unknown): string | undefined {
  if (!(error instanceof HttpException)) return undefined;
  return ApiErrorSchema.safeParse(error.getResponse()).data?.errorCode;
}

/**
 * The refusal of a service error (KD-3, «Отказы manage_task»): a missing, foreign and malformed id answer with one
 * text, so the chat learns nothing of another employee's tasks. Anything else is thrown on.
 */
function refusalOf(error: unknown, args: TaskToolArgs): Refused {
  if (!(error instanceof HttpException)) throw error;
  const code = TrackerErrorCodeSchema.parse(errorCodeOf(error));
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

/**
 * The refusal of a delegation's send (design-extras.md, «Отказы manage_task»): a chip out of the employee's reach is
 * `agent_not_visible`, a start refused is its own reason; the tracker's errors as `refusalOf`.
 */
export function delegationRefusalOf(
  error: unknown,
  args: TaskToolArgs,
): Refused {
  if (errorCodeOf(error) === 'RECORD_NOT_FOUND')
    return refused(AGENT_NOT_VISIBLE_TEXT, 'agent_not_visible');
  if (
    error instanceof AgentsError &&
    error.code === 'START_REFUSED' &&
    error.refusal !== null
  ) {
    const { reason, model } = error.refusal;
    return refused(
      `agentId: the agent cannot start work on the task: ${reason}${model === null ? '' : ` (model ${model})`}`,
      reason,
    );
  }
  return refusalOf(error, args);
}

/**
 * Whether a comment goes to the agent (design-extras.md KD-3): the employee did not keep it on the task, and the task
 * has a live conversation. A task's own conversation has no `manage_task`, so it is never the asking one.
 */
function forwards(args: TaskToolArgs, task: TrackerTaskView): boolean {
  return args.forward !== false && task.forwardTo !== null;
}

/** An agent or a deep agent the employee may choose in the chat's «+» menu, by id; undefined — none. */
function visibleAgent(
  caller: Pick<Caller, 'listed'>,
  agentId: string,
): RecordHeader | undefined {
  return caller.listed.find(
    (header) =>
      header.id === agentId &&
      (header.kind === 'agent' || header.kind === 'deep_agent') &&
      header.builtinKey !== CHAT_BUILTIN_KEY &&
      header.builtinKey !== TRAINER_BUILTIN_KEY,
  );
}

// ---------- Tools ----------

export interface TrackerChatToolsOptions {
  readonly tracker: Pick<
    TrackerService,
    'list' | 'get' | 'create' | 'update' | 'comment' | 'delete' | 'delegate'
  >;
  /** The delegation runs in a savepoint of the step's commit (design-extras.md KD-4). */
  readonly db: Pick<Db, 'savepoint'>;
  /** The language of the employee's profile, `en` while none is chosen: the delegation's start message (KD-4). */
  languageOf(ownerId: string): Promise<Language>;
  readonly logger: Logger;
}

/** The fields of a tracker tool call's log record, shared by every outcome of both tracker tools. */
function trackerCallFields(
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
    readonly delegateAgentId?: string | null;
    readonly sentTo?: string | null;
    readonly subtasks?: number;
  },
) {
  return {
    ownerId: input.caller.ownerId,
    agentId: input.caller.agentId,
    conversationId: input.caller.rootId,
    callId: input.callId,
    tool,
    action: fields.action ?? null,
    taskId: fields.taskId ?? null,
    outcome: fields.outcome,
    reason: fields.reason ?? null,
    delegateAgentId: fields.delegateAgentId ?? null,
    sentTo: fields.sentTo ?? null,
    subtasks: fields.subtasks ?? null,
  };
}

/**
 * `list_tasks` and `manage_task` of the main chat (tracker-chat design-core.md, KD-1 – KD-3): built-in and `in_commit`,
 * so the task's rows commit with the call's result and the step. `list_tasks` is `rootOnly`; `manage_task` is named by `ChatAgent` outside a
 * tracker task's conversation (design-extras.md). Each is a thin adapter over
 * `TrackerService`, the methods the tracker's routes call, for `caller.ownerId` only. The log names the employee, the
 * agent, the conversation, the call, the action, the task, the outcome and the reason; never a title, a description,
 * a label or a comment.
 */
export function createTrackerChatTools(options: TrackerChatToolsOptions) {
  const { tracker, db } = options;
  const logger = options.logger.child({ service: 'tracker.chat_tools' });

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
      logger.info(
        'tracker tool call',
        trackerCallFields(input, LIST_TASKS_TOOL, { outcome: 'success' }),
      );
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

  /** What a call did: the task its first line names, the second line, and what the log adds. */
  type Acted = {
    readonly task: { readonly id: string; readonly title: string };
    readonly done: TaskDone;
    readonly sentTo?: string | null;
  };

  /** A comment, sent to the agent when the tool decides so (KD-3). */
  async function comment(
    taskId: string,
    args: TaskToolArgs,
    caller: Caller,
  ): Promise<Acted> {
    if (args.comment === undefined)
      throw new Error('comment arguments passed the schema without a comment');
    const before = await tracker.get(taskId, caller.ownerId);
    const forward = forwards(args, before);
    const view = await tracker.comment(taskId, caller.ownerId, {
      text: args.comment,
      forward,
    });
    return {
      task: view,
      done: { action: 'comment', forwarded: forward, status: view.status },
      sentTo: forward ? (before.forwardTo?.conversationId ?? null) : null,
    };
  }

  /** The delegation in its own savepoint, so a refused send leaves none of its rows in the step's commit (KD-4). */
  async function delegate(
    taskId: string,
    args: TaskToolArgs,
    ownerId: string,
  ): Promise<Acted | Refused> {
    const agentId = args.agentId ?? null;
    const language = await options.languageOf(ownerId);
    const sent = await inSavepoint(db, () =>
      tracker.delegate(taskId, ownerId, {
        agentId,
        language,
        ...(args.note === undefined ? {} : { note: args.note }),
      }),
    );
    if (!sent.ok) return delegationRefusalOf(sent.error, args);
    const { task, conversationId } = sent.value;
    const link = task.conversations.find((c) => c.id === conversationId);
    return {
      task,
      done: {
        action: 'delegate',
        agent: agentId === null ? null : (link?.agent?.name ?? null),
        status: task.status,
      },
      sentTo: conversationId,
    };
  }

  /** Runs the action through the service. */
  async function act(
    args: TaskToolArgs,
    caller: Caller,
  ): Promise<Acted | Refused> {
    const { ownerId } = caller;
    if (args.action === 'create') {
      if (args.title === undefined)
        throw new Error('create arguments passed the schema without a title');
      const view = await tracker.create(ownerId, {
        title: args.title,
        description: args.description ?? '',
        ...(args.parentId === undefined ? {} : { parentId: args.parentId }),
      });
      return { task: view, done: { action: 'create', status: view.status } };
    }
    const { taskId } = args;
    if (taskId === undefined)
      throw new Error(
        `${args.action} arguments passed the schema without taskId`,
      );
    switch (args.action) {
      case 'change': {
        const changed = await change(taskId, ownerId, args);
        return 'kind' in changed
          ? changed
          : {
              task: changed,
              done: { action: 'change', status: changed.status },
            };
      }
      case 'comment':
        return comment(taskId, args, caller);
      case 'delete': {
        const task = await tracker.get(taskId, ownerId);
        const subtasks = await tracker.delete(taskId, ownerId);
        return { task, done: { action: 'delete', subtasks } };
      }
      case 'delegate':
        return delegate(taskId, args, ownerId);
    }
  }

  /**
   * The check before the card of a delete or a delegation (KD-1): the employee's task and the agent he may choose,
   * read outside any transaction; either missing refuses the call, and nobody is asked.
   */
  async function review(
    args: TaskToolArgs,
    caller: Caller,
  ): Promise<
    | Refused
    | { readonly kind: 'card'; readonly content: TaskConfirmationContent }
  > {
    if (args.taskId === undefined)
      throw new Error(
        `${args.action} arguments passed the schema without taskId`,
      );
    const task = await tracker
      .get(args.taskId, caller.ownerId)
      .catch((error: unknown) => refusalOf(error, args));
    if ('kind' in task) return task;
    if (args.action === 'delete') {
      const content: TaskConfirmationContent = {
        action: 'delete',
        title: task.title,
        subtasks: task.subtasks.length,
      };
      return { kind: 'card', content };
    }
    const agentId = args.agentId ?? null;
    const agent = agentId === null ? null : visibleAgent(caller, agentId);
    if (agent === undefined)
      return refused(AGENT_NOT_VISIBLE_TEXT, 'agent_not_visible');
    const content: TaskConfirmationContent = {
      action: 'delegate',
      title: task.title,
      agent: agent?.name ?? null,
      note: args.note ?? null,
    };
    return { kind: 'card', content };
  }

  const manageTask: InCommitAgentTool<TaskToolArgs> = {
    name: MANAGE_TASK_TOOL,
    description: MANAGE_DESCRIPTION,
    argsSchema: TaskToolArgsSchema,
    mode: 'in_commit',
    // Not `rootOnly`: `ChatAgent` names it, and not in a tracker task's own conversation (design-extras.md).
    // AC-06.2: a schedule's run changes no task; the tools step refuses its call `unattended` before `execute`.
    attendedOnly: true,
    // KD-1, KD-2: a delete and a delegation wait for the employee's card; without `withoutCard` plan mode hides the
    // tool, since its other calls change the task too.
    confirmation: {
      kind: AGENTS_TOOL_CONFIRMATION,
      required: (args) =>
        args.action === 'delete' || args.action === 'delegate',
      editableArgs: false,
      content() {
        throw new Error(`${MANAGE_TASK_TOOL} builds its card in review`);
      },
      review,
    },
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
      agentId: args.agentId,
      forward: args.forward,
      note: args.note !== undefined,
    }),
    async execute(input) {
      const { args, caller } = input;
      const result = await act(args, caller).catch((error: unknown) =>
        refusalOf(error, args),
      );
      if ('kind' in result) {
        logger.info(
          'tracker tool call',
          trackerCallFields(input, MANAGE_TASK_TOOL, {
            action: args.action,
            taskId: args.taskId,
            outcome: 'refused',
            reason: result.reason,
            delegateAgentId: args.agentId,
          }),
        );
        return result;
      }
      logger.info(
        'tracker tool call',
        trackerCallFields(input, MANAGE_TASK_TOOL, {
          action: args.action,
          taskId: result.task.id,
          outcome: 'success',
          delegateAgentId: args.agentId,
          sentTo: result.sentTo,
          subtasks:
            result.done.action === 'delete' ? result.done.subtasks : undefined,
        }),
      );
      return {
        kind: 'done',
        outcome: 'success',
        text: [taskLine(result.task), taskDoneLine(result.done)].join('\n'),
      };
    },
  };

  return [listTasks, manageTask] as const;
}
