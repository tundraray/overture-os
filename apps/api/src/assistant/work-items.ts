import { isQuestion } from '@overture-os/agents';
import {
  ScheduleStateSchema,
  subAgentPath,
  threadPath,
  trackerTaskPath,
  type PathTarget,
} from '@overture-os/contracts';
import type { TrackerTaskListRow } from '@overture-os/db';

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
  scheduleWorkState,
  strengthOf,
  strongest,
  trackerTaskState,
  type WorkCard,
  type WorkPlace,
  type WorkState,
} from './work-state';

/** The nearest term of an item: the day a task is due, the next run of a schedule or the send of a delayed message. */
export type WorkTerm =
  | { readonly kind: 'due'; readonly date: string }
  | { readonly kind: 'next_run' | 'delayed_message'; readonly at: Date };

/** One line of an overview: a record of the top level with everything that works for it. */
export interface WorkItem extends WorkPlace {
  readonly kind: 'activity' | 'task' | 'schedule' | 'agent' | 'chat';
  /** The open subtasks inside a task; 0 for any other item. */
  readonly openSubtasks: number;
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

/** Where a conversation is counted: inside a task or a schedule, or as an item of its own. */
type Owner =
  | { readonly kind: 'task' | 'schedule'; readonly id: string }
  | { readonly kind: 'self'; readonly quiet: boolean };

/**
 * The one item each conversation belongs to: itself when an activity links to it, its open task, else the active schedule with the nearest term, else the
 * conversation itself. That one is quiet when its task is closed or all its schedules are switched off.
 */
function ownersOf(
  records: WorkRecords,
  topOfTask: ReadonlyMap<string, string>,
  linked: ReadonlySet<string>,
): (conversationId: string) => Owner {
  const tasks = new Map(
    records.taskLinks.map((link) => [link.conversationId, link.taskId]),
  );
  const schedules = groupBy(
    records.scheduleLinks,
    (link) => link.conversationId,
  );
  return (conversationId) => {
    const isLinked = linked.has(threadPath(conversationId));
    const taskId = tasks.get(conversationId);
    const top = taskId === undefined ? undefined : topOfTask.get(taskId);
    if (top !== undefined)
      return isLinked
        ? { kind: 'self', quiet: false }
        : { kind: 'task', id: top };
    const links = schedules.get(conversationId) ?? [];
    const active = records.schedules.find(({ id }) =>
      links.some((link) => link.scheduleId === id),
    );
    if (active !== undefined)
      return isLinked
        ? { kind: 'self', quiet: false }
        : { kind: 'schedule', id: active.id };
    const isSwitchedOff =
      links.length > 0 &&
      links.every(({ state }) => state === ScheduleStateSchema.enum.paused);
    return { kind: 'self', quiet: taskId !== undefined || isSwitchedOff };
  };
}

/**
 * The state of a record others work for: the strongest of the states inside and of its own ones that need a decision;
 * its other own ones count only when nothing inside has a state.
 */
function stateWith(
  inside: readonly WorkState[],
  own: readonly [WorkState, ...WorkState[]],
): WorkState {
  const [first, ...rest] = [
    ...inside,
    ...own.filter(({ cause }) => cause.kind === 'needs_decision'),
  ];
  return strongest(first === undefined ? own : [first, ...rest]);
}

/** A task with its open subtasks and the conversations inside. */
function taskItem(
  { task }: TrackerTaskListRow,
  subtasks: readonly TrackerTaskListRow[],
  inside: readonly WorkState[],
): WorkItem {
  const own = trackerTaskState(task);
  const [due] = [task, ...subtasks.map((row) => row.task)]
    .flatMap(({ dueDate }) => dueDate ?? [])
    .toSorted();
  const subtaskStates = subtasks.map((row) => trackerTaskState(row.task));
  return {
    ...own.place,
    kind: 'task',
    openSubtasks: subtasks.length,
    term: due === undefined ? null : { kind: 'due', date: due },
    lastEntry: null,
    state: stateWith(inside, [own, ...subtaskStates]),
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
            openSubtasks: 0,
            term: null,
            lastEntry: null,
            state,
          },
        ];
  });
}

/** An open activity with the items it links to. */
function activityItem(
  { row, path }: ActivityWork,
  inside: readonly WorkItem[],
  timeZone: string,
): WorkItem {
  const place = { name: row.title, path };
  const [term] = inside
    .flatMap((item) => item.term ?? [])
    .toSorted((a, b) => termEnd(a, timeZone) - termEnd(b, timeZone));
  return {
    ...place,
    kind: 'activity',
    openSubtasks: 0,
    term: term ?? null,
    lastEntry: { text: row.lastEntry, at: row.updatedAt },
    state: stateWith(
      inside.map(({ state }) => state),
      [activityWorkState(row, place)],
    ),
  };
}

/** The items an open activity links to go inside it, inside the one changed last when several do. */
function withActivities(
  items: readonly WorkItem[],
  { activities }: WorkRecords,
  timeZone: string,
): WorkItem[] {
  const holderOf = ({ path }: WorkItem) =>
    activities.find(({ itemPaths }) => itemPaths.includes(path));
  return [
    ...activities.map((activity) =>
      activityItem(
        activity,
        items.filter((item) => holderOf(item) === activity),
        timeZone,
      ),
    ),
    ...items.filter((item) => holderOf(item) === undefined),
  ];
}

/** Every item of the user's work once, in no order; `namedBefore` — the time of the past overview. */
function itemsOf(
  records: WorkRecords,
  timeZone: string,
  namedBefore: Date | null,
): WorkItem[] {
  const linked = new Set(
    records.activities.flatMap(({ itemPaths }) => itemPaths),
  );
  const openIds = new Set(records.trackerTasks.map(({ task }) => task.id));
  // A subtask is inside its open parent; under a closed one, or linked to an activity, it is an item of its own.
  const topOfTask = new Map(
    records.trackerTasks.map(({ task }) => [
      task.id,
      task.parentId !== null &&
      openIds.has(task.parentId) &&
      !linked.has(trackerTaskPath(task.id))
        ? task.parentId
        : task.id,
    ]),
  );
  const ownerOf = ownersOf(records, topOfTask, linked);
  const nested: { ownerId: string; state: WorkState }[] = [];
  const chats: WorkItem[] = [];
  for (const conversation of records.conversations) {
    const owner = ownerOf(conversation.root.rootId);
    const state = conversationWorkState(
      conversation,
      records,
      owner.kind === 'self' && owner.quiet,
    );
    if (state === null) continue;
    if (owner.kind === 'self') chats.push(chatItem(conversation, state));
    else nested.push({ ownerId: owner.id, state });
  }
  const nestedByOwner = groupBy(nested, ({ ownerId }) => ownerId);
  const inside = (id: string) =>
    (nestedByOwner.get(id) ?? []).map(({ state }) => state);
  const tasksByTop = groupBy(
    records.trackerTasks,
    ({ task }) => topOfTask.get(task.id) ?? task.id,
  );
  const tasks = records.trackerTasks
    .filter(({ task }) => topOfTask.get(task.id) === task.id)
    .map((row) =>
      taskItem(
        row,
        (tasksByTop.get(row.task.id) ?? []).filter((other) => other !== row),
        inside(row.task.id),
      ),
    );
  const schedules = records.schedules.map((schedule): WorkItem => {
    const own = scheduleWorkState(schedule);
    return {
      ...own.place,
      kind: 'schedule',
      openSubtasks: 0,
      term:
        schedule.nextRunAt === null
          ? null
          : { kind: 'next_run', at: schedule.nextRunAt },
      lastEntry: null,
      // A refused run is not hidden by what an earlier run left.
      state: strongest([own, ...inside(schedule.id)]),
    };
  });
  return withActivities(
    [...tasks, ...schedules, ...agentItems(records, namedBefore), ...chats],
    records,
    timeZone,
  );
}

function chatItem(
  { root, delayedUntil }: WorkConversation,
  state: WorkState,
): WorkItem {
  return {
    ...conversationPlace(root),
    kind: 'chat',
    openSubtasks: 0,
    term:
      delayedUntil === null
        ? null
        : { kind: 'delayed_message', at: delayedUntil },
    lastEntry: null,
    state,
  };
}

/** The moment a term is over: a due day ends at midnight in the user's time zone. */
function termEnd(term: WorkTerm, timeZone: string): number {
  return term.kind === 'due'
    ? Temporal.PlainDate.from(term.date)
        .add({ days: 1 })
        .toZonedDateTime(timeZone).epochMilliseconds
    : term.at.getTime();
}

/**
 * The items of the user's work: by group, inside a group by the nearest term, then those without one, and of equal
 * ones the oldest event first.
 */
export function workItems(records: WorkRecords, timeZone: string): WorkItem[] {
  const namedBefore = records.assistant?.lastOverviewAt ?? null;
  const end = (item: WorkItem) =>
    item.term === null ? Infinity : termEnd(item.term, timeZone);
  return itemsOf(records, timeZone, namedBefore).toSorted((a, b) => {
    const byGroup = strengthOf(a.state) - strengthOf(b.state);
    if (byGroup !== 0) return byGroup;
    const [endA, endB] = [end(a), end(b)];
    return endA === endB
      ? a.state.at.getTime() - b.state.at.getTime()
      : endA - endB;
  });
}

/**
 * The records with the linked one as an item of its own: any out of its activity, a conversation out of its task, a
 * subtask out of its parent.
 */
function apart(all: WorkRecords, link: PathTarget): WorkRecords {
  const records = {
    ...all,
    activities: all.activities.filter(
      ({ row }) => link.kind === 'activity' && row.id === link.id,
    ),
  };
  if (link.kind === 'chat')
    return { ...records, taskLinks: [], scheduleLinks: [] };
  if (link.kind === 'task')
    return {
      ...records,
      trackerTasks: records.trackerTasks.filter(
        ({ task }) => task.id === link.id || task.parentId === link.id,
      ),
    };
  return records;
}

/**
 * The item a link names, whether an overview has it on its own or inside another one, or has named its end already;
 * `undefined` — nothing goes on in it and nothing waits.
 */
export const itemAt = (
  records: WorkRecords,
  link: PathTarget,
  path: string,
  timeZone: string,
): WorkItem | undefined =>
  itemsOf(apart(records, link), timeZone, null).find(
    (item) => item.path === path,
  );

/** The open cards of the assistant's own calls, oldest first. */
export function ownCards({ assistant, unfinished }: WorkRecords): OwnCard[] {
  return unfinished
    .filter((task) => isQuestion(task) && task.parentId === assistant?.rootId)
    .map((task) => {
      const { card, description } = cardOf(task);
      return { card, description, openedAt: task.createdAt };
    });
}
