import {
  SessionTaskStatusSchema,
  type ActivityLink,
} from '@overture-os/contracts';

import type {
  ActivityProgress,
  SpendByShare,
  WorkDestination,
  WorkDetails,
  WorkReading,
  WorkRest,
  WorkSpend,
} from './work-details.service';
import {
  askedFor,
  dataText,
  itemLine,
  KINDS,
  linkTo,
  readLine,
  timeIn,
} from './work-overview-text';
import type { WorkBlock } from './work-progress';
import {
  SPEND_SHARES,
  sumSpend,
  type Spend,
  type SpendShare,
} from './work-spend';

/** The lines one part of the answer has. */
const LINES_PER_PART = 15;
/** The characters of a question or a report one line shows. */
const TEXT_LENGTH = 400;

const RESTS: Record<WorkRest, string> = {
  read: 'Nothing goes on in it, and everything in it is read.',
  stopped: 'Stopped.',
  done: 'Done.',
  failed: 'Failed: its goal is not reached.',
  cancelled: 'Cancelled.',
  paused: 'Paused: it does not run.',
  completed: 'Completed: it does not run any more.',
};

const SHARES: Record<SpendShare, string> = {
  lead: 'lead agent',
  subagents: 'its sub-agents',
  earlier_runs: 'earlier runs of the same work',
  compaction: 'compaction of the history',
  schedule: "a schedule's checks",
};

const dollars = (usd: number): string => `$${usd.toFixed(4)}`;

/** A sum with calls of an unknown price is only the least the work cost. */
function spendText({ costUsd, unpriced }: Spend): string {
  return unpriced === 0
    ? dollars(costUsd)
    : `at least ${dollars(costUsd)}, the price of ${unpriced} ${unpriced === 1 ? 'call' : 'calls'} is unknown`;
}

const total = (shares: SpendByShare): string =>
  spendText(sumSpend(Object.values(shares)));

function spendLines(spend: WorkSpend): string[] {
  if (spend.kind === 'shared')
    return [
      'Spend: it writes into a shared conversation, so its spend is a part of the spend of that conversation and is not split by schedules.',
    ];
  return [
    `Spend: ${total(spend.shares)}, in US dollars.`,
    ...SPEND_SHARES.map(
      (share) => `- ${SHARES[share]}: ${spendText(spend.shares[share])}`,
    ),
    ...spend.overspent.map(
      ({ model, quotaUsd, spentUsd }) =>
        `Over the quota: the user spent ${dollars(spentUsd)} of the quota of ${dollars(quotaUsd)} on the model ${dataText(model)} this month.`,
    ),
  ];
}

const ownSpendLine = (shares: SpendByShare): string =>
  `Your own conversation with the user, not a part of any work item: ${total(shares)}; of it ${SHARES.compaction} ${spendText(shares.compaction)}, ${SHARES.schedule} ${spendText(shares.schedule)}.`;

/** A part of the answer with its heading and its last lines; nothing for a part the item does not have. */
function part(heading: string, lines: readonly string[]): string[] {
  if (lines.length === 0) return [];
  const left = lines.length - LINES_PER_PART;
  return [
    `${heading}:`,
    ...lines.slice(-LINES_PER_PART).map((line) => `- ${line}`),
    ...(left > 0 ? [`- and ${left} more`] : []),
  ];
}

function blockLine(block: WorkBlock, timeOf: (moment: Date) => string): string {
  const name = `"${dataText(block.name)}"`;
  const at = timeOf(block.at);
  switch (block.kind) {
    case 'card':
      return `${name} waits for ${askedFor(block.card)}, since ${at}`;
    case 'interrupted':
      return `${name} was interrupted ${at} and waits for a message of the user`;
    case 'waits_for_place':
      return `${name} waits for a free place, since ${at}`;
    case 'failed':
      return `${name} failed ${at}${block.reason === null ? '' : `: ${dataText(block.reason)}`}`;
  }
}

function destinationText(destination: WorkDestination): string {
  switch (destination.kind) {
    case 'assistant':
      return 'your conversation with the user';
    case 'none':
      return 'no conversation the user can open';
    case 'new_conversations':
      return 'a new conversation for each run';
    case 'conversation':
      return linkTo(destination.place);
  }
}

function linkText(link: ActivityLink): string {
  switch (link.state) {
    case 'open':
      return linkTo({ name: link.title, path: link.href });
    case 'deleted':
      return `a deleted ${link.kind}`;
    case 'unavailable':
      return `a ${link.kind} closed to the user`;
  }
}

function activityLines(
  { status, entries }: ActivityProgress,
  timeOf: (moment: Date) => string,
): string[] {
  return [
    `Status: ${status}.`,
    ...part(
      'Entries, the latest last',
      entries
        .toReversed()
        .map((entry) =>
          [
            timeOf(entry.createdAt),
            ...(entry.status === null ? [] : [entry.status]),
            `"${dataText(entry.text, TEXT_LENGTH)}"`,
            ...entry.links.map(linkText),
          ].join(' '),
        ),
    ),
  ];
}

function detailsText(details: WorkDetails): string[] {
  const { item, kind, place, rest, question, steps, working, activity } =
    details;
  const timeOf = timeIn(details);
  const closed = steps.filter(
    ({ status }) => status === SessionTaskStatusSchema.enum.completed,
  );
  const open = steps.filter((step) => !closed.includes(step));
  return [
    readLine(details),
    item === undefined
      ? `${linkTo(place)} - ${KINDS[kind]}. ${RESTS[rest.kind]} Last changed ${timeOf(rest.at)}.`
      : itemLine(item, details),
    ...(question === null
      ? []
      : [
          `${activity === null ? 'Question' : 'Goal'}: "${dataText(question, TEXT_LENGTH)}"`,
        ]),
    ...(activity === null ? [] : activityLines(activity, timeOf)),
    ...part(
      'The last answer of the conversation itself',
      details.answers.map(
        (answer) =>
          `${linkTo(answer)}, ${timeOf(answer.at)}: "${dataText(answer.text, TEXT_LENGTH)}"`,
      ),
    ),
    ...part('Found out', [
      ...closed.map(({ subject }) => `step done: ${dataText(subject)}`),
      ...details.reports.map(
        (report) =>
          `report of an agent ${linkTo(report)}: ${dataText(report.text, TEXT_LENGTH)}`,
      ),
    ]),
    ...part('Being checked', [
      ...open.map(({ subject }) => `open step: ${dataText(subject)}`),
      ...working.map((direction) => `works: ${linkTo(direction)}`),
    ]),
    ...part('A message waits, not read yet, for', details.unread.map(linkTo)),
    ...part(
      'Blocked',
      details.blocks.map((block) => blockLine(block, timeOf)),
    ),
    ...part(
      'Sources, the latest first',
      details.sources.map(
        ({ title, url }) =>
          `${dataText(title)} - ${dataText(url, TEXT_LENGTH)}`,
      ),
    ),
    `The answer comes to: ${destinationText(details.destination)}.`,
    ...spendLines(details.spend),
    ...(details.assistantSpend === null
      ? []
      : [ownSpendLine(details.assistantSpend)]),
  ];
}

/** What a link names as the assistant reads it: how far the item is and what it cost, or the spend of its own conversation. */
export function workReadingText(reading: WorkReading): string {
  return reading.kind === 'assistant'
    ? `${ownSpendLine(reading.spend)} In US dollars.`
    : detailsText(reading.details).join('\n');
}
