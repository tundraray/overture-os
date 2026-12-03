import { randomUUID } from 'node:crypto';
import { HttpException, Inject, Injectable } from '@nestjs/common';
import { AgentsError, signalConversation } from '@overture-os/agents';
import {
  type ConversationState,
  type TrackerCommentBody,
  type TrackerDelegationBody,
  type TrackerDelegationResponse,
  type TrackerErrorCode,
  type TrackerFeedItem,
  type TrackerReportArgs,
  type TrackerTaskConversation,
  type TrackerTaskCreateBody,
  type TrackerTaskListQuery,
  type TrackerTaskListResponse,
  type TrackerTaskPatchBody,
  type TrackerTaskStatus,
  type TrackerTaskSummary,
  TrackerAuthorSchema,
  TrackerTaskPrioritySchema,
  TrackerTaskStatusSchema,
  type TrackerTaskView,
} from '@overture-os/contracts';
import {
  AgentsRepository,
  ConversationsRepository,
  Db,
  RuntimeTasksRepository,
  type TrackerTaskEventRow,
  type TrackerTaskLinkListRow,
  type TrackerTaskListRow,
  type TrackerTaskRow,
  TrackerTasksRepository,
} from '@overture-os/db';
import { QUESTION_TASK_TYPE } from '@overture-os/runtime';
import { conversationState } from '../chat/threads/chat-status';
import { ConversationsService } from '../chat/threads/conversations.service';
import { apiError } from '../common/api-error';
import { isUuid } from '../common/is-uuid';
import { lastTaskComments } from '../chat/task-text';
import { startMessage } from './start-message';

/** The states of conversations in the order they need the employee (AC-10.2). */
const ORDER: readonly ConversationState[] = [
  'waiting_for_you',
  'failed',
  'new_answer',
  'working',
];

/**
 * The state of a task's row in the list (task-tracker design-server.md, KD-6): of the states of its live
 * conversations, the one that needs the employee first; `null` — every one is read and idle, or none is live.
 */
function taskState(
  states: readonly (ConversationState | null)[],
): ConversationState | null {
  return ORDER.find((state) => states.includes(state)) ?? null;
}

/**
 * HTTP status and constant message of each tracker error code (task-tracker design-server.md, «Error handling»).
 * One body per 404, so another employee's task answers exactly as a missing one.
 */
const ANSWERS: Record<TrackerErrorCode, { status: number; message: string }> = {
  TRACKER_TASK_NOT_FOUND: { status: 404, message: 'Task not found' },
  TRACKER_NO_CONVERSATION: {
    status: 409,
    message: 'The task has no live conversation',
  },
  TRACKER_NESTED_SUBTASK: {
    status: 409,
    message: 'A subtask cannot have subtasks',
  },
  VALIDATION_FAILED: { status: 400, message: 'Validation failed' },
};

/** The answer of a tracker error code, body `ApiErrorSchema`. */
function trackerError(code: TrackerErrorCode): HttpException {
  const { status, message } = ANSWERS[code];
  return apiError(status, code, message);
}

const { todo, in_progress, in_review, needs_decision, done, cancelled } =
  TrackerTaskStatusSchema.enum;

/** The statuses only the employee leaves: `tracker_report` changes no status of a closed task (Invariant 1). */
const CLOSED_STATUSES: readonly TrackerTaskStatus[] = [done, cancelled];

/** What a `tracker_report` call did (task-tracker design-server.md, Contract Definitions). */
export type TrackerReportOutcome = 'reported' | 'task_deleted' | 'task_closed';

/**
 * The send to a conversation the employee deleted meanwhile (KD-5): its id is taken by its rows (`THREAD_NOT_FOUND`
 * of the send), or the delete and the send took turns on the root (`AGENT_NOT_FOUND` of `agents`).
 */
const conversationGone = (error: unknown): boolean =>
  (error instanceof HttpException && error.getStatus() === 404) ||
  (error instanceof AgentsError && error.code === 'AGENT_NOT_FOUND');

/** The list without `status`: every task but `done` and `cancelled` (AC-01.3). */
const OPEN_STATUSES: readonly TrackerTaskStatus[] = [
  todo,
  in_progress,
  in_review,
  needs_decision,
];

/** The order of feed entries written at one moment, in one transaction (DC-4): a note before its delegation. */
const FEED_RANK: Record<TrackerFeedItem['kind'], number> = {
  created: 0,
  comment: 1,
  delegated: 2,
  status: 3,
};

const isLive = (row: TrackerTaskLinkListRow): boolean =>
  row.conversationDeletedAt === null;

function toFeedItem(row: TrackerTaskEventRow): TrackerFeedItem {
  const at = row.createdAt.toISOString();
  const author = TrackerAuthorSchema.parse(row.author);
  if (row.kind === 'status')
    return {
      kind: 'status',
      at,
      status: TrackerTaskStatusSchema.parse(row.status),
      author,
      conversationId: row.conversationId,
    };
  if (row.text === null)
    throw new Error(`Tracker comment ${row.id} has no text`);
  return {
    kind: 'comment',
    at,
    id: row.id,
    author,
    text: row.text,
    conversationId: row.conversationId,
  };
}

/** The task's feed, oldest first: its creation, its delegations from the links and its stored entries (KD-6). */
function feedOf(
  task: TrackerTaskRow,
  links: readonly TrackerTaskLinkListRow[],
  events: readonly TrackerTaskEventRow[],
): TrackerFeedItem[] {
  const items: TrackerFeedItem[] = [
    { kind: 'created', at: task.createdAt.toISOString() },
    ...links.map(({ link }): TrackerFeedItem => ({
      kind: 'delegated',
      at: link.delegatedAt.toISOString(),
      conversationId: link.conversationId,
    })),
    ...events.map(toFeedItem),
  ];
  return items.sort(
    (a, b) => a.at.localeCompare(b.at) || FEED_RANK[a.kind] - FEED_RANK[b.kind],
  );
}

/** The parent of a list row: its id and title; `null` for a top-level task. The cascade keeps a subtask's parent. */
function parentOf(row: TrackerTaskListRow) {
  const { parentId, id } = row.task;
  if (parentId === null) return null;
  if (row.parentTitle === null)
    throw new Error(`Tracker task ${id} has no parent row`);
  return { id: parentId, title: row.parentTitle };
}

/**
 * A row of the list or of a task's subtasks with the state of its live conversations (tracker-extras KD-3, DC-5).
 */
function toSummary(
  row: TrackerTaskListRow,
  links: readonly TrackerTaskLinkListRow[],
  states: ReadonlyMap<string, ConversationState | null>,
): TrackerTaskSummary {
  const { task } = row;
  return {
    id: task.id,
    title: task.title,
    status: TrackerTaskStatusSchema.parse(task.status),
    priority: TrackerTaskPrioritySchema.parse(task.priority),
    dueDate: task.dueDate,
    labels: task.labels,
    parent: parentOf(row),
    subtaskCounts: { done: row.subtasksDone, total: row.subtasksTotal },
    updatedAt: task.updatedAt.toISOString(),
    state: taskState(
      links
        .filter(({ link }) => link.taskId === task.id)
        .map(({ link }) => states.get(link.conversationId) ?? null),
    ),
  };
}

function toConversation(
  row: TrackerTaskLinkListRow,
  states: ReadonlyMap<string, ConversationState | null>,
): TrackerTaskConversation {
  const { link } = row;
  return {
    id: link.conversationId,
    title: row.conversationTitle,
    agent:
      link.agentName === null
        ? null
        : { id: link.agentId, name: link.agentName },
    delegatedAt: link.delegatedAt.toISOString(),
    deleted: !isLive(row),
    state: isLive(row) ? (states.get(link.conversationId) ?? null) : null,
  };
}

/**
 * An employee's tracker tasks (task-tracker design-server.md, C3, Flow 3): the routes' rules. The
 * owner is the session's; another employee's task answers as a missing one, and so does an id that is not a UUID.
 * The state of the conversations is read with the chat list's facts, once per read (KD-6). A change of the title
 * and a delete send `change` `summary` to each conversation of the task, in the transaction of the write (KD-1).
 */
@Injectable()
export class TrackerService {
  constructor(
    private readonly db: Db,
    @Inject(TrackerTasksRepository)
    private readonly tasks: TrackerTasksRepository,
    @Inject(ConversationsRepository)
    private readonly conversations: ConversationsRepository,
    /** The sender of the conversation's own events (`signalConversation`). */
    @Inject(RuntimeTasksRepository)
    private readonly signals: RuntimeTasksRepository,
    @Inject(AgentsRepository) private readonly agents: AgentsRepository,
    private readonly chats: ConversationsService,
  ) {}

  /**
   * The owner's tasks and subtasks filtered by status and label, in the order of `sort` (tracker-extras KD-3), each
   * with its parent, its subtask counts and the state of its live conversations, read once for all rows.
   */
  async list(
    ownerId: string,
    query: TrackerTaskListQuery,
  ): Promise<TrackerTaskListResponse> {
    const rows = await this.tasks.listOwned({
      ownerId,
      ...(query.status === 'all'
        ? {}
        : {
            statuses:
              query.status === undefined ? OPEN_STATUSES : [query.status],
          }),
      ...(query.label === undefined ? {} : { label: query.label }),
      sort: query.sort,
    });
    const links = (
      await this.tasks.links(rows.map((row) => row.task.id))
    ).filter(isLive);
    const states = await this.statesOf(links);
    return { tasks: rows.map((row) => toSummary(row, links, states)) };
  }

  /**
   * A task, or with `parentId` a subtask of the owner's top-level task (tracker-extras KD-2, Flow 1): a missing,
   * foreign or malformed parent is 404 `TRACKER_TASK_NOT_FOUND`, a parent that is itself a subtask is 409
   * `TRACKER_NESTED_SUBTASK`; nothing is created then, and the parent is never changed. Priority, due date and labels
   * start empty (AC-01.1).
   */
  async create(
    ownerId: string,
    body: TrackerTaskCreateBody,
  ): Promise<TrackerTaskView> {
    const parent =
      body.parentId === undefined
        ? undefined
        : await this.owned(body.parentId, ownerId);
    if (parent !== undefined && parent.parentId !== null)
      throw trackerError('TRACKER_NESTED_SUBTASK');
    const task = await this.tasks.insert({
      ownerId,
      title: body.title,
      description: body.description,
      status: todo,
      parentId: parent?.id ?? null,
    });
    return this.toView(task);
  }

  async get(id: string, ownerId: string): Promise<TrackerTaskView> {
    return this.toView(await this.owned(id, ownerId));
  }

  /**
   * Changes the title, the description, the status, the priority, the due date or the labels (AC-02.1): a status
   * really changed is a feed entry of the employee (DC-3), a title really changed is `summary` of each conversation
   * of the task (DC-8). The priority, the due date and the labels write no feed entry and send no event
   * (tracker-extras KD-6).
   */
  async update(
    id: string,
    ownerId: string,
    patch: TrackerTaskPatchBody,
  ): Promise<TrackerTaskView> {
    const task = await this.db.transaction(async () => {
      const before = await this.owned(id, ownerId);
      const after = await this.tasks.update(id, ownerId, patch);
      if (after === undefined) throw trackerError('TRACKER_TASK_NOT_FOUND');
      if (patch.status !== undefined && patch.status !== before.status)
        await this.tasks.insertEvent({
          taskId: id,
          kind: 'status',
          author: TrackerAuthorSchema.enum.employee,
          conversationId: null,
          text: null,
          status: patch.status,
        });
      if (patch.title !== undefined && patch.title !== before.title)
        await this.signalSummary(
          ownerId,
          await this.tasks.conversationIds([id]),
        );
      return after;
    });
    return this.toView(task);
  }

  /**
   * Deletes the task with its feed and links, and its subtasks with theirs by the cascade of one command; the
   * conversations stay (AC-09.2, tracker-extras KD-4). The ids of the conversations of the task and its subtasks are
   * read before the delete, and each gets `summary` (DC-8, tracker-extras DC-7). Returns how many subtasks went with
   * it, for the route's log (tracker-extras NFR-03).
   */
  async delete(id: string, ownerId: string): Promise<number> {
    return this.db.transaction(async () => {
      await this.owned(id, ownerId);
      const subtasks = await this.tasks.subtasks(id, ownerId);
      const conversationIds = await this.tasks.conversationIds([
        id,
        ...subtasks.map((row) => row.task.id),
      ]);
      if (!(await this.tasks.delete(id, ownerId)))
        throw trackerError('TRACKER_TASK_NOT_FOUND');
      await this.signalSummary(ownerId, conversationIds);
      return subtasks.length;
    });
  }

  /**
   * The employee's comment (AC-03.2), and with `forward` (Flow 3, KD-5) its text as a message without a chip to the
   * live conversation delegated last, in one transaction: none is live, or it was deleted before the send — 409
   * `TRACKER_NO_CONVERSATION`, nothing written. The send writes the conversation's root before the task's row.
   */
  async comment(
    id: string,
    ownerId: string,
    body: TrackerCommentBody,
  ): Promise<TrackerTaskView> {
    const task = await this.db.transaction(async () => {
      await this.owned(id, ownerId);
      const conversationId = body.forward
        ? await this.forward(id, ownerId, body.text)
        : null;
      const touched = await this.touched(id, ownerId);
      await this.tasks.insertEvent({
        taskId: id,
        kind: 'comment',
        author: TrackerAuthorSchema.enum.employee,
        conversationId,
        text: body.text,
        status: null,
      });
      return touched;
    });
    return this.toView(task);
  }

  /**
   * Flow 1, KD-2: one transaction — the start message, with the status the delegation sets and the task's parent or
   * subtasks as they are now (tracker-extras Flow 3), to a new conversation
   * with the task's title and the tracker mark, then `in_progress` without a status entry, the note as the employee's
   * comment and the link with the agent's name now. A refused send (404 `RECORD_NOT_FOUND`, 409 `START_REFUSED`) rolls everything back and leaves
   * as it came; a task deleted meanwhile is 404 `TRACKER_TASK_NOT_FOUND`. No quota is checked here (AC-04.5).
   */
  async delegate(
    id: string,
    ownerId: string,
    body: TrackerDelegationBody,
  ): Promise<TrackerDelegationResponse> {
    const conversationId = randomUUID();
    const task = await this.db.transaction(async () => {
      const before = await this.owned(id, ownerId);
      const parent =
        before.parentId === null
          ? undefined
          : await this.tasks.findOwned(before.parentId, ownerId);
      const subtasks = await this.tasks.subtasks(id, ownerId);
      const events = await this.tasks.events(id);
      const links = await this.tasks.links([id]);
      const text = startMessage({
        language: body.language,
        title: before.title,
        description: before.description,
        status: in_progress,
        priority: before.priority,
        dueDate: before.dueDate,
        labels: before.labels,
        parent: parent ?? null,
        subtasks: subtasks.map((row) => row.task),
        comments: lastTaskComments(events, links, body.note),
        withAgent: body.agentId !== null,
      });
      await this.chats.sendWithoutKey(
        conversationId,
        ownerId,
        {
          text,
          ...(body.agentId === null ? {} : { recordId: body.agentId }),
        },
        { title: before.title, trackerTask: true },
      );
      const delegated = await this.tasks.update(id, ownerId, {
        status: in_progress,
      });
      if (delegated === undefined) throw trackerError('TRACKER_TASK_NOT_FOUND');
      if (body.note !== undefined)
        await this.tasks.insertEvent({
          taskId: id,
          kind: 'comment',
          author: TrackerAuthorSchema.enum.employee,
          conversationId,
          text: body.note,
          status: null,
        });
      await this.tasks.insertLink({
        conversationId,
        taskId: id,
        agentId: body.agentId,
        agentName:
          body.agentId === null ? null : await this.agentName(body.agentId),
      });
      return delegated;
    });
    return { conversationId, task: await this.toView(task) };
  }

  /**
   * `tracker_report` of the chat of the conversation `rootId` (Flow 2): the task is the one its link names, never
   * an argument (AC-07.2). No link — `task_deleted`, nothing written (AC-07.4); a closed task keeps its status and
   * gets the comment — `task_closed` (AC-02.3). The comment is the delegation agent's (AC-03.1); `updatedAt` rises
   * only when something is written. Runs in the step's commit, which holds the conversation's root first.
   */
  async report(
    rootId: string,
    args: TrackerReportArgs,
  ): Promise<{ outcome: TrackerReportOutcome; taskId: string | null }> {
    const found = await this.tasks.findByConversation(rootId);
    if (found === undefined) return { outcome: 'task_deleted', taskId: null };
    const { id, ownerId } = found.task;
    const changed =
      args.status === undefined
        ? undefined
        : await this.tasks.updateStatusUnless(id, args.status, [
            ...CLOSED_STATUSES,
            args.status,
          ]);
    const current =
      changed ??
      (args.comment === undefined
        ? await this.tasks.findOwned(id, ownerId)
        : await this.tasks.update(id, ownerId, {}));
    if (current === undefined) return { outcome: 'task_deleted', taskId: id };
    if (args.comment !== undefined)
      await this.tasks.insertEvent({
        taskId: id,
        kind: 'comment',
        author: TrackerAuthorSchema.enum.agent,
        conversationId: rootId,
        text: args.comment,
        status: null,
      });
    if (changed !== undefined && args.status !== undefined)
      await this.tasks.insertEvent({
        taskId: id,
        kind: 'status',
        author: TrackerAuthorSchema.enum.agent,
        conversationId: rootId,
        text: null,
        status: args.status,
      });
    const closed =
      args.status !== undefined &&
      changed === undefined &&
      CLOSED_STATUSES.includes(TrackerTaskStatusSchema.parse(current.status));
    return { outcome: closed ? 'task_closed' : 'reported', taskId: id };
  }

  /** Sends the comment to the task's live conversation delegated last; its id, or 409 `TRACKER_NO_CONVERSATION`. */
  private async forward(
    id: string,
    ownerId: string,
    text: string,
  ): Promise<string> {
    const target = (await this.tasks.links([id])).find(isLive);
    if (target === undefined) throw trackerError('TRACKER_NO_CONVERSATION');
    const { conversationId } = target.link;
    try {
      await this.chats.sendWithoutKey(conversationId, ownerId, { text });
    } catch (error) {
      if (conversationGone(error))
        throw trackerError('TRACKER_NO_CONVERSATION');
      throw error;
    }
    return conversationId;
  }

  /** Raises the task's `updatedAt` before a feed entry: a task deleted meanwhile is `TRACKER_TASK_NOT_FOUND`. */
  private async touched(id: string, ownerId: string): Promise<TrackerTaskRow> {
    const row = await this.tasks.update(id, ownerId, {});
    if (row === undefined) throw trackerError('TRACKER_TASK_NOT_FOUND');
    return row;
  }

  /** The name of the delegation's agent now: the send's chip rule has just passed it, so its row exists. */
  private async agentName(agentId: string): Promise<string> {
    const row = await this.agents.findAny(agentId);
    if (row === undefined)
      throw new Error(`Delegation agent ${agentId} has no row`);
    return row.name;
  }

  /** The owner's task; a malformed, missing or foreign id is `TRACKER_TASK_NOT_FOUND`. */
  private async owned(id: string, ownerId: string): Promise<TrackerTaskRow> {
    const row = isUuid(id)
      ? await this.tasks.findOwned(id, ownerId)
      : undefined;
    if (row === undefined) throw trackerError('TRACKER_TASK_NOT_FOUND');
    return row;
  }

  /** `change` `summary` of each conversation to its owner, sent when the open transaction commits (KD-1). */
  private async signalSummary(
    ownerId: string,
    conversationIds: readonly string[],
  ): Promise<void> {
    for (const threadId of conversationIds)
      await signalConversation(this.signals, {
        ownerId,
        event: { type: 'change', data: { threadId, kind: 'summary' } },
      });
  }

  /** The state of each live conversation, from one read of the facts (KD-6). */
  private async statesOf(
    live: readonly TrackerTaskLinkListRow[],
  ): Promise<Map<string, ConversationState | null>> {
    const facts = await this.conversations.stateFacts(
      live.map(({ link }) => link.conversationId),
      QUESTION_TASK_TYPE,
    );
    return new Map(facts.map((row) => [row.rootId, conversationState(row)]));
  }

  /**
   * The task's screen: the task with its parent and subtask counts, its subtasks oldest first, its feed, and the
   * links of the task and its subtasks with the facts of their live conversations, each read once (tracker-extras
   * DC-6). A task deleted meanwhile is `TRACKER_TASK_NOT_FOUND`.
   */
  private async toView(written: TrackerTaskRow): Promise<TrackerTaskView> {
    const listed = await this.tasks.findOwnedListed(
      written.id,
      written.ownerId,
    );
    if (listed === undefined) throw trackerError('TRACKER_TASK_NOT_FOUND');
    const { task } = listed;
    const subtasks = await this.tasks.subtasks(task.id, task.ownerId);
    const events = await this.tasks.events(task.id);
    const allLinks = await this.tasks.links([
      task.id,
      ...subtasks.map((row) => row.task.id),
    ]);
    const live = allLinks.filter(isLive);
    const states = await this.statesOf(live);
    const links = allLinks.filter(({ link }) => link.taskId === task.id);
    const forward = links.find(isLive);
    const summary = toSummary(listed, live, states);
    return {
      id: task.id,
      title: task.title,
      description: task.description,
      status: summary.status,
      priority: summary.priority,
      dueDate: summary.dueDate,
      labels: summary.labels,
      parent: summary.parent,
      subtaskCounts: summary.subtaskCounts,
      subtasks: subtasks.map((row) => toSummary(row, live, states)),
      createdAt: task.createdAt.toISOString(),
      updatedAt: task.updatedAt.toISOString(),
      conversations: links.map((row) => toConversation(row, states)),
      feed: feedOf(task, links, events),
      forwardTo:
        forward === undefined
          ? null
          : {
              conversationId: forward.link.conversationId,
              title: forward.conversationTitle,
            },
    };
  }
}
