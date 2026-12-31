import { Inject, Injectable, type OnModuleInit } from '@nestjs/common';

import {
  AgentsError,
  done,
  refused,
  ToolRegistry,
  type InCommitAgentTool,
  type ToolRefusal,
} from '@overture-os/agents';
import { LOGGER, type Logger } from '@overture-os/common';
import {
  AGENTS_TOOL_CONFIRMATION,
  LIST_TASKS_TOOL,
  MANAGE_ACTIVITY_TOOL,
  MANAGE_TASK_TOOL,
  TASK_ACCESS_DROPPED_LINE,
  TASK_DONE_LINE,
  TaskCallSchema,
  taskLine,
  TaskToolArgsSchema,
  TrackerAccessSchema,
  TrackerTaskListQuerySchema,
  type TaskCall,
  type TaskChat,
  type TaskToolArgs,
  type TrackerDeletionContent,
  type TrackerTaskListQuery,
  type TrackerTaskView,
} from '@overture-os/contracts';
import {
  Db,
  IdentityUsersRepository,
  TrackerTasksRepository,
} from '@overture-os/db';
import { CLOCK, inSavepoint, type Clock } from '@overture-os/runtime';

import { errorCodeOf } from '../common/api-error';
import { isUuid } from '../common/is-uuid';

import {
  localTime,
  NO_RULE,
  RULE_FORMS,
  timeLines,
  timeRefusalOf,
  whenWith,
} from './time-in-words';
import { TrackerService } from './tracker.service';

const NOT_STEPS =
  'These are the tasks of the user on the page "Tasks" of Overture OS. They are not your own list of steps, which task_create and task_update keep, and not the issues of an MCP server.';

const LIST_DESCRIPTION = [
  "List the user's tasks and the current local date, time and day of the week.",
  'Of each task: id, title, state, time, next run, agent, chat, access and instruction.',
  `Call it before ${MANAGE_TASK_TOOL}: to find the task the user means, to count a date like "tomorrow", and to see whether the task exists already. Call it also when the user asks about their tasks.`,
  NOT_STEPS,
].join('\n');

const MANAGE_DESCRIPTION = [
  'Create, change, pause, resume or delete a task of the user: an instruction an agent does once, at a time or again and again, such as "every weekday at 9 send me new incidents" or "remind me tomorrow".',
  `Before create call ${LIST_TASKS_TOOL}. If the user already has such a task, create nothing: name it and offer to change it.`,
  'create without a rule starts the task once, now, in the background, in a chat of its own; do so when the user names no time.',
  RULE_FORMS,
  'change: pass taskId and only the fields that change.',
  'The runs write to a chat of their own; when the user wants the answers here, as in "remind me here", pass chat: "this_conversation".',
  'delete asks the user on a card first; the chats of the task stay.',
  'At its time a task created or changed here only reads. Full access, which lets it make changes without the user, is given only by the user in the form of the task: say so when they ask for it.',
  'After the call tell the user the title, the next run and where it answers, and that full access is gone when the result says so.',
  NOT_STEPS,
].join('\n');

/** One text for a malformed, a missing and another user's id. */
const NOT_FOUND = refused(
  `taskId: the user has no such task. Take the id from ${LIST_TASKS_TOOL}.`,
);

const CHAT_NEEDS_TIME = refused(
  'chat: only a task with a rule writes to this chat or to a new chat each time',
);

const IN_ASSISTANT = refused(
  `chat: a task cannot write to your conversation with the user. For a reminder or a repeated check here start an activity with a rule by ${MANAGE_ACTIVITY_TOOL}.`,
);

const END_NEEDS_RULE = refused('rule: endDate needs a rule');

/** What the chat of a call and its user are to the tools. */
type Caller = {
  readonly ownerId: string;
  readonly rootId: string;
  readonly installationId: string | null;
};

type Call<Action extends TaskCall['action']> = Extract<
  TaskCall,
  { action: Action }
>;

/** The task after the action, and whether full access was taken away. */
interface Acted {
  readonly task: TrackerTaskView;
  readonly accessDropped: boolean;
}

function chatText({ conversation, newChatPerRun }: TrackerTaskView): string {
  if (newChatPerRun) return 'a new chat each run';
  if (conversation === null) return 'its own chat, opened by the first run';

  const whose = conversation.own ? 'its own chat' : 'a chat the user chose';
  return conversation.deleted
    ? `${whose}, deleted`
    : `${whose}, ${conversation.id} ${conversation.title}`;
}

/** The state, the time and the place of a task, a line each. */
function factLines(task: TrackerTaskView): string[] {
  const { when, nextRunAt, paused, state } = task;
  return [
    `state: ${state}${task.lastRefusal === null ? '' : `, the last run was refused: ${task.lastRefusal}`}`,
    ...(when === null
      ? ['time: none, it runs once at its creation']
      : timeLines(when, {
          paused,
          nextRunAt: nextRunAt === null ? null : new Date(nextRunAt),
        })),
    `chat: ${chatText(task)}`,
  ];
}

const listedTask = (task: TrackerTaskView): string =>
  [
    `- id: ${task.id}`,
    ...[
      `title: ${task.title}`,
      ...factLines(task),
      `agent: ${task.agent === null ? 'the chat agent' : `${task.agent.id} ${task.agent.name}`}`,
      `access: ${task.access}`,
      `instruction: ${task.instruction}`,
    ].map((line) => `  ${line}`),
  ].join('\n');

/** The refusal the model reads of an error of the service; an unexpected error is thrown on. */
function refusalOf(error: unknown): ToolRefusal {
  if (error instanceof AgentsError && error.refusal !== null) {
    return refused(
      `The task cannot start now: ${error.refusal.reason}. Nothing was created.`,
      error.refusal.reason,
    );
  }

  const time = timeRefusalOf(error);
  if (time !== undefined) return time;

  switch (errorCodeOf(error)) {
    case 'TRACKER_TASK_NOT_FOUND':
      return NOT_FOUND;
    case 'RECORD_NOT_FOUND':
      return refused(
        'agentId: there is no agent with this id among the agents the user can start',
        'agent_not_visible',
      );
    default:
      throw error;
  }
}

/**
 * `list_tasks` and `manage_task` of a conversation's main agent over `TrackerService`, for the owner of the call: the
 * task, its first run and the result of the call commit with the step. The log holds no title and no instruction.
 */
@Injectable()
export class TaskTools implements OnModuleInit {
  private readonly logger: Logger;

  private readonly listTasks: InCommitAgentTool<TrackerTaskListQuery, string> =
    {
      name: LIST_TASKS_TOOL,
      readOnly: true,
      description: LIST_DESCRIPTION,
      argsSchema: TrackerTaskListQuerySchema,
      mode: 'in_commit',
      rootOnly: true,
      loggedArgs: ({ state, q }) => ({ state, queryLength: q?.length }),
      prepare: async ({ args, caller: { ownerId } }) => {
        const [timeZone, tasks] = await Promise.all([
          this.tracker.timeZoneOf(ownerId),
          this.tracker.listViews(ownerId, args),
        ]);

        return [
          `Now: ${localTime(this.clock.now(), timeZone)} (${timeZone})`,
          tasks.length === 0 ? 'Tasks: none' : `Tasks (${tasks.length}):`,
          ...tasks.map(listedTask),
        ].join('\n');
      },
      execute: async ({ prepared }) => done(prepared),
    };

  private readonly manageTask: InCommitAgentTool<TaskToolArgs> = {
    name: MANAGE_TASK_TOOL,
    description: MANAGE_DESCRIPTION,
    argsSchema: TaskToolArgsSchema,
    mode: 'in_commit',
    rootOnly: true,
    // The run of a task at its time changes no task.
    attendedOnly: true,
    confirmation: {
      kind: AGENTS_TOOL_CONFIRMATION,
      required: ({ action }) => action === 'delete',
      editableArgs: false,
      review: async ({ taskId }, { ownerId }) => {
        const task =
          taskId !== undefined && isUuid(taskId)
            ? await this.tasks.findOwned(taskId, ownerId)
            : undefined;

        if (task === undefined) return NOT_FOUND;

        const content: TrackerDeletionContent = { title: task.title };
        return { kind: 'card', content };
      },
    },
    loggedArgs: ({ action, taskId, agentId, rule, chat }) => ({
      action,
      taskId,
      agentId,
      ruleKind: rule?.kind,
      chat,
    }),
    execute: async ({ args, caller, callId, installationId }) => {
      const call = TaskCallSchema.parse(args);

      // A refused start takes its own writes back and leaves the step its result.
      const result = await inSavepoint(this.db, () =>
        this.act(call, {
          ownerId: caller.ownerId,
          rootId: caller.rootId,
          installationId: installationId ?? null,
        }),
      );

      if (!result.ok) return refusalOf(result.error);
      if ('kind' in result.value) return result.value;

      const { task, accessDropped } = result.value;

      this.logger.info('task changed in words', {
        agentId: caller.agentId,
        callId,
        action: call.action,
        taskId: task.id,
        accessDropped,
      });

      return done(
        [
          taskLine(task),
          TASK_DONE_LINE[call.action],
          ...(accessDropped ? [TASK_ACCESS_DROPPED_LINE] : []),
          ...(call.action === 'delete' ? [] : factLines(task)),
        ].join('\n'),
      );
    },
  };

  constructor(
    @Inject(ToolRegistry) private readonly registry: ToolRegistry,
    private readonly db: Db,
    private readonly tracker: TrackerService,
    private readonly tasks: TrackerTasksRepository,
    private readonly users: IdentityUsersRepository,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(LOGGER) logger: Logger,
  ) {
    this.logger = logger.child({ service: 'tracker.task_tools' });
  }

  onModuleInit(): void {
    this.registry.register(this.listTasks);
    this.registry.register(this.manageTask);
  }

  private async act(
    call: TaskCall,
    caller: Caller,
  ): Promise<Acted | ToolRefusal> {
    const { ownerId } = caller;

    switch (call.action) {
      case 'create':
        return this.create(call, caller);
      case 'change':
        return this.change(call, caller);
      case 'pause':
      case 'resume':
        return {
          task: await this.tracker.update(
            call.taskId,
            ownerId,
            { paused: call.action === 'pause' },
            'chat_tool',
          ),
          accessDropped: false,
        };
      case 'delete': {
        const task = await this.tracker.get(call.taskId, ownerId);
        await this.tracker.delete(call.taskId, ownerId);
        return { task, accessDropped: false };
      }
    }
  }

  private async create(
    { title, instruction, agentId = null, chat, ...time }: Call<'create'>,
    caller: Caller,
  ): Promise<Acted | ToolRefusal> {
    const { ownerId, installationId } = caller;
    const task = { title, instruction, agentId };
    if (time.rule === undefined) {
      if (time.endDate !== undefined && time.endDate !== null) {
        return END_NEEDS_RULE;
      }
      if (chat !== undefined && chat !== 'own') return CHAT_NEEDS_TIME;

      return {
        task: await this.tracker.create(
          ownerId,
          { ...task, when: null },
          installationId,
        ),
        accessDropped: false,
      };
    }
    if (await this.isAssistantChat(chat, caller)) return IN_ASSISTANT;

    return {
      task: await this.tracker.create(
        ownerId,
        {
          ...task,
          when: {
            rule: time.rule,
            timeZone: time.timeZone ?? (await this.tracker.timeZoneOf(ownerId)),
            endDate: time.endDate ?? null,
          },
          newChatPerRun: chat === 'new_each_run',
          ...(chat === 'this_conversation'
            ? { conversationId: caller.rootId }
            : {}),
          access: TrackerAccessSchema.enum.read,
        },
        installationId,
      ),
      accessDropped: false,
    };
  }

  /** A change in words always leaves the task with read access. */
  private async change(
    { taskId, title, instruction, agentId, chat, ...time }: Call<'change'>,
    caller: Caller,
  ): Promise<Acted | ToolRefusal> {
    const { ownerId, rootId } = caller;
    const saved = await this.tracker.get(taskId, ownerId);

    const when = whenWith(
      saved.when,
      time,
      await this.tracker.timeZoneOf(ownerId),
    );

    if (when === null) return NO_RULE;
    if (chat !== undefined && chat !== 'own' && !(when ?? saved.when)) {
      return CHAT_NEEDS_TIME;
    }
    if (await this.isAssistantChat(chat, caller)) return IN_ASSISTANT;

    const place =
      chat ??
      (when !== undefined && hasLostChat(saved)
        ? await this.placeOfLost(rootId)
        : undefined);

    return {
      task: await this.tracker.update(
        taskId,
        ownerId,
        {
          title,
          instruction,
          agentId,
          when,
          access: TrackerAccessSchema.enum.read,
          ...(place === undefined ? {} : placeChange(place, rootId)),
        },
        'chat_tool',
      ),
      accessDropped: saved.access === TrackerAccessSchema.enum.full,
    };
  }

  /** The runs of a task whose chosen chat is deleted come to the chat of the call, but never to the assistant's. */
  private async placeOfLost(rootId: string): Promise<TaskChat> {
    return (await this.isAssistant(rootId)) ? 'own' : 'this_conversation';
  }

  private async isAssistantChat(
    chat: TaskChat | undefined,
    { rootId }: Caller,
  ): Promise<boolean> {
    return chat === 'this_conversation' && this.isAssistant(rootId);
  }

  private async isAssistant(rootId: string): Promise<boolean> {
    return (await this.users.assistantOwner(rootId)) !== undefined;
  }
}

/** The user chose the chat of the runs, and it is deleted. */
const hasLostChat = ({ conversation }: TrackerTaskView): boolean =>
  conversation !== null && conversation.deleted && !conversation.own;

/** The change that sends the runs to `place`; `rootId` — the chat of the call. */
function placeChange(place: TaskChat, rootId: string) {
  switch (place) {
    case 'own':
      return { newChatPerRun: false, conversationId: null };
    case 'new_each_run':
      return { newChatPerRun: true };
    case 'this_conversation':
      return { newChatPerRun: false, conversationId: rootId };
  }
}
