import { isQuestion } from '@overture-os/agents';
import {
  subAgentPath,
  threadPath,
  type PathTarget,
} from '@overture-os/contracts';

import type { TaskReading } from '../tracker/state';

import type {
  ActivityWork,
  WorkConversation,
  WorkRecords,
} from './work-records';
import {
  activityWorkState,
  cardOf,
  conversationPlace,
  conversationWorkState,
  runWorkState,
  strengthOf,
  strongest,
  taskWorkState,
  type WorkCard,
  type WorkPlace,
  type WorkState,
} from './work-state';

/** The nearest term of an item: the next run of a task or an activity, or the send of a delayed message. */
export interface WorkTerm {
  readonly kind: 'next_run' | 'delayed_message';
  readonly at: Date;
}

/** One line of an overview: a record of the top level with everything that works for it. */
export interface WorkItem extends WorkPlace {
  readonly kind: 'activity' | 'task' | 'agent' | 'chat';
  readonly term: WorkTerm | null;
  /** The last entry of an activity; `null` for any other item. */
  readonly lastEntry: { readonly text: string; readonly at: Date } | null;
  readonly state: WorkState;
}

/** An open card of the assistant itself: not an item of work. */
export interface OwnCard {
  readonly card: WorkCard;
  readonly description: string;
  readonly openedAt: Date;
}

function groupBy<Row>(
  rows: readonly Row[],
  keyOf: (row: Row) => string,
): Map<string, Row[]> {
  const groups = new Map<string, Row[]>();

  for (const row of rows) {
    const group = groups.get(keyOf(row));
    if (group === undefined) groups.set(keyOf(row), [row]);
    else group.push(row);
  }

  return groups;
}

/**
 * The state of a record others work for: the strongest inside, unless its own is stronger; its own idle one counts only
 * when nothing inside has a state.
 */
function stateWith(inside: readonly WorkState[], own: WorkState): WorkState {
  const [first, ...rest] = inside;
  if (first === undefined) return own;

  const best = strongest([first, ...rest]);
  return own.cause.kind !== 'idle' && strengthOf(own) < strengthOf(best)
    ? own
    : best;
}

const nextRun = (at: Date | null): WorkTerm | null =>
  at === null ? null : { kind: 'next_run', at };

/** A task with the conversations its runs opened. */
function taskItem(
  reading: TaskReading,
  inside: readonly WorkState[],
): WorkItem {
  const own = taskWorkState(reading);
  return {
    ...own.place,
    kind: 'task',
    term: nextRun(reading.row.task.nextRunAt),
    lastEntry: null,
    state: stateWith(inside, own),
  };
}

function agentItems(
  { assistant, ...work }: WorkRecords,
  namedBefore: Date | null,
): WorkItem[] {
  if (assistant === null) return [];

  const { rootId, runs } = assistant;
  return runs.flatMap((run) => {
    const state = runWorkState(run, work, { rootId, namedBefore });
    return state === null
      ? []
      : [
          {
            name: run.description,
            path: subAgentPath(rootId, run.taskId),
            kind: 'agent',
            term: null,
            lastEntry: null,
            state,
          },
        ];
  });
}

/** An open activity with the items it links to. */
function activityItem(
  activity: ActivityWork,
  inside: readonly WorkItem[],
): WorkItem {
  const { row, path } = activity;
  const place = { name: row.title, path };

  const [term] = [nextRun(row.nextRunAt), ...inside.map((item) => item.term)]
    .flatMap((item) => item ?? [])
    .toSorted((a, b) => a.at.getTime() - b.at.getTime());

  return {
    ...place,
    kind: 'activity',
    term: term ?? null,
    lastEntry: { text: row.lastEntry, at: row.lastEntryAt },
    state: stateWith(
      inside.map(({ state }) => state),
      activityWorkState(activity, place),
    ),
  };
}

/** The items an open activity links to go inside it, inside the one changed last when several do. */
function withActivities(
  items: readonly WorkItem[],
  { activities }: WorkRecords,
): WorkItem[] {
  const holderOf = ({ path }: WorkItem) =>
    activities.find(({ itemPaths }) => itemPaths.includes(path));

  return [
    ...activities.map((activity) =>
      activityItem(
        activity,
        items.filter((item) => holderOf(item) === activity),
      ),
    ),
    ...items.filter((item) => holderOf(item) === undefined),
  ];
}

/** A conversation whose last answer counts as read: of its news only a failure after that answer is left. */
const withAnswerRead = (conversation: WorkConversation): WorkConversation => {
  const { facts } = conversation;
  return {
    ...conversation,
    facts: {
      ...facts,
      seenThroughSeq: Math.max(facts.seenThroughSeq, facts.lastAnswerSeq ?? 0),
    },
  };
};

/** The conversations the last runs of the tasks went to and have no answer in yet. */
const awaitedIn = (
  tasks: WorkRecords['tasks'],
): { conversationId: string; taskId: string }[] =>
  tasks.flatMap(({ row, lastRun }) =>
    lastRun?.run.conversationId && lastRun.run.answerSeq === null
      ? [{ conversationId: lastRun.run.conversationId, taskId: row.task.id }]
      : [],
  );

/** Every item of the user's work once, in no order; `namedBefore` — the time of the past overview. */
function itemsOf(records: WorkRecords, namedBefore: Date | null): WorkItem[] {
  const linked = new Set(
    records.activities.flatMap(({ itemPaths }) => itemPaths),
  );

  const openTasks = new Set(records.tasks.map(({ row }) => row.task.id));

  const openedByDone = new Set(
    records.taskLinks
      .filter(({ taskId }) => !openTasks.has(taskId))
      .map(({ conversationId }) => conversationId),
  );

  // Inside a task that is not done: the conversations its runs opened and the one its last run waits for an answer in,
  // unless an activity links to the conversation.
  const taskOf = new Map(
    [
      ...records.taskLinks.filter(({ taskId }) => openTasks.has(taskId)),
      ...awaitedIn(records.tasks),
    ]
      .filter(({ conversationId }) => !linked.has(threadPath(conversationId)))
      .map(({ conversationId, taskId }) => [conversationId, taskId]),
  );

  const inside: { taskId: string; state: WorkState }[] = [];
  const chats: WorkItem[] = [];

  for (const conversation of records.conversations) {
    const { rootId } = conversation.root;

    const state = conversationWorkState(
      openedByDone.has(rootId) ? withAnswerRead(conversation) : conversation,
      records,
    );

    if (state === null) continue;

    const taskId = taskOf.get(rootId);
    if (taskId === undefined) chats.push(chatItem(conversation, state));
    else inside.push({ taskId, state });
  }

  const insideOf = groupBy(inside, ({ taskId }) => taskId);

  const tasks = records.tasks.map((reading) =>
    taskItem(
      reading,
      (insideOf.get(reading.row.task.id) ?? []).map(({ state }) => state),
    ),
  );

  return withActivities(
    [...tasks, ...agentItems(records, namedBefore), ...chats],
    records,
  );
}

function chatItem(
  { root, delayedUntil }: WorkConversation,
  state: WorkState,
): WorkItem {
  return {
    ...conversationPlace(root),
    kind: 'chat',
    term:
      delayedUntil === null
        ? null
        : { kind: 'delayed_message', at: delayedUntil },
    lastEntry: null,
    state,
  };
}

/**
 * The items of the user's work: by group, inside a group by the nearest term, then those without one, and of equal
 * ones the oldest event first.
 */
export function workItems(records: WorkRecords): WorkItem[] {
  const namedBefore = records.assistant?.lastOverviewAt ?? null;
  const end = (item: WorkItem) => item.term?.at.getTime() ?? Infinity;
  return itemsOf(records, namedBefore).toSorted((a, b) => {
    const byGroup = strengthOf(a.state) - strengthOf(b.state);
    if (byGroup !== 0) return byGroup;

    const [endA, endB] = [end(a), end(b)];
    return endA === endB
      ? a.state.at.getTime() - b.state.at.getTime()
      : endA - endB;
  });
}

/** The records with the linked one as an item of its own: any out of its activity, a conversation out of its task. */
function apart(all: WorkRecords, link: PathTarget): WorkRecords {
  return {
    ...all,
    activities: all.activities.filter(
      ({ row }) => link.kind === 'activity' && row.id === link.id,
    ),
    ...(link.kind === 'chat' ? { tasks: [], taskLinks: [] } : {}),
  };
}

/**
 * The item a link names, whether an overview has it on its own or inside another one, or has named its end already;
 * `undefined` — nothing goes on in it and nothing waits.
 */
export const itemAt = (
  records: WorkRecords,
  link: PathTarget,
  path: string,
): WorkItem | undefined =>
  itemsOf(apart(records, link), null).find((item) => item.path === path);

/** The open cards of the assistant's own calls, oldest first. */
export function ownCards({ assistant, unfinished }: WorkRecords): OwnCard[] {
  return unfinished
    .filter((task) => isQuestion(task) && task.parentId === assistant?.rootId)
    .map((task) => {
      const { card, description } = cardOf(task);
      return { card, description, openedAt: task.createdAt };
    });
}
