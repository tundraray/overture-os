import { startOfText } from '@overture-os/agents';
import {
  AGENTS_CONNECT_CONFIRMATION,
  AGENTS_QUESTION_CONFIRMATION,
} from '@overture-os/contracts';

import type { OwnCard, WorkItem } from './work-items';
import type { ReadMoment, WorkOverview } from './work-overview.service';
import {
  groupOf,
  type WorkCard,
  type WorkCause,
  type WorkGroup,
} from './work-state';

const NAME_LENGTH = 80;
const ENTRY_LENGTH = 200;

const HEADINGS: Record<WorkGroup, string> = {
  waits_for_user: 'WAITS FOR THE USER',
  failed: 'FAILED',
  ready: 'READY',
  waits_for_place: 'WAITS FOR A FREE PLACE',
  waits_for_agents: 'WAITS FOR OTHER AGENTS',
  working: 'WORKING',
  idle: 'OPEN, NOBODY WORKS ON IT',
  waits_for_date: 'WAITS FOR A DATE',
};

export const KINDS: Record<WorkItem['kind'], string> = {
  activity: 'your activity',
  task: 'task',
  schedule: 'schedule',
  agent: 'your agent',
  chat: 'chat',
};

export const counted = (count: number, one: string, many: string): string =>
  `${count} ${count === 1 ? one : many}`;

/** A text people, models or servers wrote, as data: one line, cut, with the marks of Markdown escaped. */
export function dataText(text: string, length = NAME_LENGTH): string {
  return startOfText(text.replaceAll(/\s+/g, ' ').trim(), length).replaceAll(
    /[\\`[\]<>"]/g,
    String.raw`\$&`,
  );
}

export const linkTo = ({
  name,
  path,
}: {
  name: string;
  path: string;
}): string => `[${dataText(name)}](${path})`;

/** `HH:MM` of today in the time zone, with the date for another day. */
export function timeIn({
  readAt,
  timeZone,
}: ReadMoment): (moment: Date) => string {
  const local = (moment: Date) =>
    Temporal.Instant.fromEpochMilliseconds(moment.getTime()).toZonedDateTimeISO(
      timeZone,
    );
  const today = local(readAt).toPlainDate();
  return (moment) => {
    const date = local(moment).toPlainDate();
    const time = local(moment)
      .toPlainTime()
      .toString({ smallestUnit: 'minute' });
    return date.equals(today) ? time : `${date.toString()} ${time}`;
  };
}

/** What a card asks for: the name of the action only. */
export function askedFor({ kind, tool, server }: WorkCard): string {
  if (kind === AGENTS_CONNECT_CONFIRMATION)
    return `a connection to the server ${dataText(server ?? tool)}`;
  if (kind === AGENTS_QUESTION_CONFIRMATION) return 'an answer to a question';
  const action = dataText(tool);
  return server === null
    ? `a decision on ${action}`
    : `a decision on ${action} of ${dataText(server)}`;
}

/** The cause of a state with the time of its last event; `where` — the record inside the item it is in, if any. */
function causeText(
  cause: WorkCause,
  where: string,
  at: string,
  timeOf: (moment: Date) => string,
): string {
  switch (cause.kind) {
    case 'card':
      return `Waits for ${askedFor(cause.card)}${where}. Since ${at}.`;
    case 'interrupted':
      return `Interrupted${where}, waits for a message of the user. Since ${at}.`;
    case 'needs_decision':
      return `Needs a decision${where}. Since ${at}.`;
    case 'failed':
      return `Failed ${at}${where}${cause.reason === null ? '' : `: ${dataText(cause.reason)}`}.`;
    case 'refused_run':
      return `The last run${where}, ${at}, did not start: ${cause.reason}.`;
    case 'unread_answer':
      return `Answered ${at}${where}, the user has not opened it yet.`;
    case 'finished':
      return `Finished ${at}${where}.`;
    case 'in_review':
      return `In review${where}. Since ${at}.`;
    case 'waits_for_place':
      return `Waits for a free place${where}: as many agents work as may at once. Started ${at}.`;
    case 'waits_for_agents':
      return `Waits for other agents${where}: ${cause.names.map((name) => `"${dataText(name)}"`).join(', ')}. Started ${at}.`;
    case 'working':
      return `Works${where}. Started ${at}.`;
    case 'idle':
      return `Nobody works on it. Changed ${at}.`;
    case 'delayed_message':
      return `Waits for ${timeOf(cause.at)}, when a delayed message is sent${where}. Last changed ${at}.`;
    case 'next_run':
      return cause.ran
        ? `Waits for its next run${where}. Last run ${at}.`
        : `Waits for its first run${where}. Created ${at}.`;
  }
}

/** The nearest term of the item as a part of its head. */
function termText(
  { term }: WorkItem,
  timeOf: (moment: Date) => string,
): string {
  if (term === null) return '';
  switch (term.kind) {
    case 'due':
      return `, due ${term.date}`;
    case 'next_run':
      return `, next run ${timeOf(term.at)}`;
    case 'delayed_message':
      return `, message to be sent ${timeOf(term.at)}`;
  }
}

/** An item with its state and cause in one line. */
export function itemLine(item: WorkItem, read: ReadMoment): string {
  const timeOf = timeIn(read);
  const { cause, at, place } = item.state;
  const head = [
    `${linkTo(item)} - ${KINDS[item.kind]}`,
    item.openSubtasks === 0
      ? ''
      : `, ${counted(item.openSubtasks, 'open subtask', 'open subtasks')}`,
    termText(item, timeOf),
  ].join('');
  const entry =
    item.lastEntry === null
      ? ''
      : ` Last entry ${timeOf(item.lastEntry.at)}: "${dataText(item.lastEntry.text, ENTRY_LENGTH)}".`;
  const where = place.path === item.path ? '' : ` in ${linkTo(place)}`;
  return `${head}.${entry} ${causeText(cause, where, timeOf(at), timeOf)}`;
}

function cardLine(
  { card, description, openedAt }: OwnCard,
  overview: WorkOverview,
): string {
  return `Your card: "${dataText(description)}" asks for ${askedFor(card)}, since ${timeIn(overview)(openedAt)}.`;
}

/** The start of the first line: the time of the reads in the time zone of the turn. */
export function readLine({ readAt, timeZone }: ReadMoment): string {
  const now = Temporal.Instant.fromEpochMilliseconds(readAt.getTime())
    .toZonedDateTimeISO(timeZone)
    .toPlainDateTime()
    .toString({ smallestUnit: 'minute' })
    .replace('T', ' ');
  return `Read at ${now} (${timeZone}).`;
}

/**
 * The overview as the assistant reads it: the time of the reads and the number of items, its own open cards, then the
 * items by group.
 */
export function workOverviewText(overview: WorkOverview): string {
  const { items, ownCards } = overview;
  const total =
    items.length === 0
      ? 'No work items'
      : counted(items.length, 'work item', 'work items');
  const cards =
    ownCards.length === 0
      ? ''
      : `; ${counted(ownCards.length, 'card of yours waits', 'cards of yours wait')} for the user`;
  return [
    `${readLine(overview)} ${total}${cards}.`,
    ...ownCards.map((card) => cardLine(card, overview)),
    ...items.flatMap((item, index) => {
      const group = groupOf(item.state);
      const previous = items[index - 1];
      const heading =
        previous !== undefined && groupOf(previous.state) === group
          ? []
          : [HEADINGS[group]];
      return [...heading, `${index + 1}. ${itemLine(item, overview)}`];
    }),
  ].join('\n');
}
