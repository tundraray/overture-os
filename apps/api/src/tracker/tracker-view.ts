import {
  type ConversationState,
  type TrackerFeedItem,
  type TrackerTaskConversation,
  type TrackerTaskSummary,
  TrackerAuthorSchema,
  TrackerTaskPrioritySchema,
  TrackerTaskStatusSchema,
} from '@overture-os/contracts';
import type {
  TrackerTaskEventRow,
  TrackerTaskLinkListRow,
  TrackerTaskListRow,
  TrackerTaskRow,
} from '@overture-os/db';

// The tracker's rows mapped into what its routes answer (task-tracker design-server.md, Contract Definitions).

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

/** The order of feed entries written at one moment, in one transaction (DC-4): a note before its delegation. */
const FEED_RANK: Record<TrackerFeedItem['kind'], number> = {
  created: 0,
  comment: 1,
  delegated: 2,
  status: 3,
};

export const isLive = (row: TrackerTaskLinkListRow): boolean =>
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
export function feedOf(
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
export function toSummary(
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

export function toConversation(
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
