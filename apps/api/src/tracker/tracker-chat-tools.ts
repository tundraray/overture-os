import {
  HttpException,
  Inject,
  Injectable,
  type OnModuleInit,
} from '@nestjs/common';

import {
  AgentsError,
  done,
  inRootLaunchSet,
  refused,
  ToolRegistry,
  type InCommitAgentTool,
  type RecordHeader,
  type ToolRefusal,
  type ToolReview,
} from '@overture-os/agents';
import { LOGGER, type Logger } from '@overture-os/common';
import {
  AGENTS_TOOL_CONFIRMATION,
  isStartableKind,
  LanguageSchema,
  LIST_TASKS_TOOL,
  ListTasksArgsSchema,
  MANAGE_TASK_TOOL,
  TaskCallSchema,
  taskDoneLine,
  taskLine,
  TaskToolArgsSchema,
  TRACKER_LABELS_MAX,
  TrackerErrorCodeSchema,
  type ListTasksArgs,
  type TaskCall,
  type TaskConfirmationContent,
  type TaskDone,
  type TaskToolArgs,
  type TrackerTaskSummary,
} from '@overture-os/contracts';
import { Db } from '@overture-os/db';
import { inSavepoint } from '@overture-os/runtime';

import { errorCodeOf } from '../common/api-error';
import { UsersService } from '../identity/users/users.service';

import { TrackerService } from './tracker.service';

// ---------- Descriptions ----------

/** Both descriptions tell the user's tasks apart from the agent's own list of steps. */
const NOT_STEPS =
  "These are the user's tasks, not your own list of steps: task_create, task_update, task_get and task_list keep the steps of your current work; a request to write down, show or change a task of the user goes to list_tasks or manage_task.";

const LIST_DESCRIPTION = [
  'List the user\'s tasks in the Overture OS tracker "Tasks": id, title, status, priority, due date, labels, parent task and subtasks done.',
  'Without status the list holds only open tasks; pass done, cancelled or all only when the user asks about them.',
  'Take the id for manage_task from this list.',
  NOT_STEPS,
].join('\n');

const MANAGE_DESCRIPTION = [
  'Create, change, comment on, delete or delegate a task of the user in the Overture OS tracker "Tasks". Call it only when the user asks for it in their message.',
  'create, change and comment are done at once, without a confirmation. delete and delegate first ask the user on a confirmation card and run only when they confirm.',
  'It is not the tracker of an MCP server: tools of an external tracker are other tools.',
  'create takes a title, a description and a parentId; set priority, due date and labels of the new task with a change and the id from the result.',
  'change: pass taskId and only the fields that change; addLabels and removeLabels keep the other labels.',
  'comment: the comment also goes to the agent working on the task; pass forward: false only when the user says not to send it to the agent.',
  'delete removes the task with its subtasks. delegate starts an agent on the task in a new conversation: take agentId from list_records, and leave it out when the user names no agent, which gives the task to the chat agent.',
  "A due date is YYYY-MM-DD, counted from today's date in the context of this turn.",
  NOT_STEPS,
  'The result starts with "Task <id>: <title>"; tell the user the task by its title.',
].join('\n');

// ---------- Text ----------

const NOT_FOUND_TEXT = "there is no task with this id among the user's tasks";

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

/** The task's labels after a change: the saved ones without the removed, then the added that are new. */
function mergedLabels(
  saved: readonly string[],
  add: readonly string[],
  remove: readonly string[],
): string[] {
  const kept = saved.filter((label) => !remove.includes(label));
  return [...new Set([...kept, ...add])];
}

/** What the card's check reads of its caller: the user and the records he may choose. */
type Caller = {
  readonly ownerId: string;
  readonly listed: readonly RecordHeader[];
};

// ---------- Refusals ----------

const AGENT_NOT_VISIBLE_TEXT =
  'agentId: there is no such agent among the agents the user can choose in the chat';

/**
 * The refusal of a service error: a missing, foreign and malformed id answer with one
 * text, so the chat learns nothing of another user's tasks. Anything else is thrown on.
 */
function refusalOf(
  error: unknown,
  { action }: Pick<TaskCall, 'action'>,
): ToolRefusal {
  if (!(error instanceof HttpException)) throw error;
  const code = TrackerErrorCodeSchema.parse(errorCodeOf(error));
  const field = action === 'create' ? 'parentId' : 'taskId';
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
 * The refusal of a delegation's send: a chip out of the user's reach is
 * `agent_not_visible`, a start refused is its own reason; the tracker's errors as `refusalOf`.
 */
export function delegationRefusalOf(error: unknown): ToolRefusal {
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
  return refusalOf(error, { action: 'delegate' });
}

// ---------- Tools ----------

/** What a call did: the task its first line names, the second line, and what the log adds. */
interface Acted {
  readonly task: { readonly id: string; readonly title: string };
  readonly done: TaskDone;
  readonly sentTo?: string | null;
}

/** The call of one action. */
type CallOf<Action extends TaskCall['action']> = Extract<
  TaskCall,
  { action: Action }
>;

/**
 * `list_tasks` and `manage_task` of the main chat: built-in and `in_commit`, so the task's rows commit with the call's
 * result and the step. `list_tasks` is `rootOnly`; `manage_task` is named by `ChatAgent` outside a tracker task's
 * conversation. Each is a thin adapter over `TrackerService`, the methods the tracker's routes call, for
 * `caller.ownerId` only. The log never names a title, a description, a label or a comment.
 */
@Injectable()
export class TrackerChatTools implements OnModuleInit {
  private readonly logger: Logger;

  private readonly listTasks: InCommitAgentTool<ListTasksArgs, string> = {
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
    prepare: async ({ args, caller }) => {
      const { tasks } = await this.tracker.list(caller.ownerId, {
        ...args,
        sort: 'updated',
      });
      return tasks.length === 0
        ? 'Tasks: none'
        : `Tasks (${tasks.length}):\n${tasks.map(taskText).join('\n')}`;
    },
    execute: async ({ prepared }) => done(prepared),
  };

  private readonly manageTask: InCommitAgentTool<TaskToolArgs> = {
    name: MANAGE_TASK_TOOL,
    description: MANAGE_DESCRIPTION,
    argsSchema: TaskToolArgsSchema,
    mode: 'in_commit',
    // Not `rootOnly`: `ChatAgent` names it, and not in a tracker task's own conversation.
    // A schedule's run changes no task; the tools step refuses its call `unattended` before `execute`.
    attendedOnly: true,
    // A delete and a delegation wait for the user's card; without `withoutCard` plan mode refuses every call, since the
    // other calls change the task too.
    confirmation: {
      kind: AGENTS_TOOL_CONFIRMATION,
      required: ({ action }) => action === 'delete' || action === 'delegate',
      editableArgs: false,
      review: (args, caller) => this.review(TaskCallSchema.parse(args), caller),
    },
    // Titles, descriptions, labels and comments are the user's text: only what names the call goes to the log.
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
    execute: async ({ args, caller, callId }) => {
      const call = TaskCallSchema.parse(args);
      const result = await this.act(call, caller.ownerId).catch(
        (error: unknown) => refusalOf(error, call),
      );
      if ('kind' in result) return result;
      // The runner's record of the call has none of these: the task a create made, the conversation a comment or
      // a delegation went to, the subtasks a delete took.
      this.logger.info('tracker tool call', {
        agentId: caller.agentId,
        callId,
        taskId: result.task.id,
        sentTo: result.sentTo ?? null,
        subtasks: result.done.action === 'delete' ? result.done.subtasks : null,
      });
      return done(
        [taskLine(result.task), taskDoneLine(result.done)].join('\n'),
      );
    },
  };

  constructor(
    @Inject(ToolRegistry) private readonly registry: ToolRegistry,
    private readonly tracker: TrackerService,
    private readonly users: UsersService,
    private readonly db: Db,
    @Inject(LOGGER) logger: Logger,
  ) {
    this.logger = logger.child({ service: 'tracker.chat_tools' });
  }

  onModuleInit(): void {
    this.registry.register(this.listTasks);
    this.registry.register(this.manageTask);
  }

  /** Runs the action through the service. */
  private async act(
    call: TaskCall,
    ownerId: string,
  ): Promise<Acted | ToolRefusal> {
    switch (call.action) {
      case 'create': {
        const view = await this.tracker.create(ownerId, {
          title: call.title,
          description: call.description ?? '',
          ...(call.parentId === undefined ? {} : { parentId: call.parentId }),
        });
        return { task: view, done: { action: 'create', status: view.status } };
      }
      case 'change':
        return this.change(call, ownerId);
      case 'comment':
        return this.comment(call, ownerId);
      case 'delete': {
        const task = await this.tracker.get(call.taskId, ownerId);
        const subtasks = await this.tracker.delete(call.taskId, ownerId);
        return { task, done: { action: 'delete', subtasks } };
      }
      case 'delegate':
        return this.delegate(call, ownerId);
    }
  }

  /**
   * A change of the named fields, the labels merged into the saved ones. Merged labels past the limit are refused on
   * `addLabels`.
   */
  private async change(
    call: CallOf<'change'>,
    ownerId: string,
  ): Promise<Acted | ToolRefusal> {
    const { taskId, title, description, status, priority, dueDate } = call;
    const touchesLabels =
      call.addLabels !== undefined || call.removeLabels !== undefined;
    const labels = touchesLabels
      ? mergedLabels(
          (await this.tracker.get(taskId, ownerId)).labels,
          call.addLabels ?? [],
          call.removeLabels ?? [],
        )
      : undefined;
    if (labels !== undefined && labels.length > TRACKER_LABELS_MAX)
      return refused(
        `addLabels: a task has at most ${TRACKER_LABELS_MAX} labels`,
      );
    const view = await this.tracker.update(taskId, ownerId, {
      title,
      description,
      status,
      priority,
      dueDate,
      labels,
    });
    return { task: view, done: { action: 'change', status: view.status } };
  }

  /**
   * A comment. It also goes to the agent when the user did not keep it on the task and the task has a live
   * conversation. A task's own conversation has no `manage_task`, so it is never the asking one.
   */
  private async comment(
    call: CallOf<'comment'>,
    ownerId: string,
  ): Promise<Acted> {
    const { forwardTo } = await this.tracker.get(call.taskId, ownerId);
    const forward = call.forward !== false && forwardTo !== null;
    const view = await this.tracker.comment(
      call.taskId,
      ownerId,
      { text: call.comment, forward },
      null,
    );
    return {
      task: view,
      done: { action: 'comment', forwarded: forward, status: view.status },
      sentTo: forward ? forwardTo.conversationId : null,
    };
  }

  /**
   * The delegation in its own savepoint, so a refused send leaves none of its rows in the step's commit. It starts in
   * the language of the user's profile, `en` while none is chosen.
   */
  private async delegate(
    call: CallOf<'delegate'>,
    ownerId: string,
  ): Promise<Acted | ToolRefusal> {
    const agentId = call.agentId ?? null;
    const { language } = await this.users.findOr404(ownerId);
    const sent = await inSavepoint(this.db, () =>
      this.tracker.delegate(
        call.taskId,
        ownerId,
        {
          agentId,
          language: LanguageSchema.nullable().parse(language) ?? 'en',
          ...(call.note === undefined ? {} : { note: call.note }),
        },
        null,
      ),
    );
    if (!sent.ok) return delegationRefusalOf(sent.error);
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

  /**
   * The check before the card of a delete or a delegation: the user's task and the agent he may choose, read outside
   * any transaction; either missing refuses the call, and nobody is asked.
   */
  private async review(call: TaskCall, caller: Caller): Promise<ToolReview> {
    if (call.action !== 'delete' && call.action !== 'delegate')
      throw new Error(`manage_task asks for no card to ${call.action}`);
    const task = await this.tracker
      .get(call.taskId, caller.ownerId)
      .catch((error: unknown) => refusalOf(error, call));
    if ('kind' in task) return task;
    if (call.action === 'delete') {
      const content: TaskConfirmationContent = {
        action: 'delete',
        title: task.title,
        subtasks: task.subtasks.length,
      };
      return { kind: 'card', content };
    }
    const agentId = call.agentId ?? null;
    // The card offers only an agent the send accepts: the chat's one launch-set rule.
    const agent =
      agentId === null
        ? null
        : caller.listed.find(
            (header) =>
              header.id === agentId &&
              isStartableKind(header.kind) &&
              inRootLaunchSet(header),
          );
    if (agent === undefined)
      return refused(AGENT_NOT_VISIBLE_TEXT, 'agent_not_visible');
    const content: TaskConfirmationContent = {
      action: 'delegate',
      title: task.title,
      agent: agent?.name ?? null,
      note: call.note ?? null,
    };
    return { kind: 'card', content };
  }
}
