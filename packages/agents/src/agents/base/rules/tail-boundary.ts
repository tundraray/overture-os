import { procedureNameOf } from '@overture-os/contracts';

import { tokensOfBytes } from '../../../model';
import { withoutInnerCalls, type HistoryEntry } from '../../../session';

import { entryBytes } from './compaction-rules';

/** The tail's share of the room the threshold leaves the history after the answer room: a quarter. */
const TAIL_SHARE_DIVISOR = 4;

/** Where a compaction cuts the history it sees. */
export interface TailBoundary {
  /** `seq` of the last entry the summary covers; the entries after it and before the compaction entry are the tail. */
  readonly throughSeq: number;
  /** The tail's entries. */
  readonly tailEntries: number;
  /** The tail's tokens by the request estimate. */
  readonly tailTokens: number;
  /** The tail's last step alone is larger than its room: its long tool results go by their preview. */
  readonly oversized: boolean;
}

/**
 * The entries the model reads verbatim: after the last summary and what it covers, the summary itself left out —
 * a previous compaction or the trainer's transcript of an inherited history. A fork's prefix is never among them.
 */
function ownEntries(entries: readonly HistoryEntry[]): HistoryEntry[] {
  const lastSummary = entries.findLast((entry) => entry.kind === 'compaction');

  const coveredThrough =
    lastSummary?.kind === 'compaction' ? lastSummary.content.throughSeq : 0;

  return entries.filter(
    (entry) => entry.seq > coveredThrough && entry.kind !== 'compaction',
  );
}

/**
 * The entries in whole steps: a step ends when every call of its model answer has its result, an answer without
 * calls at once, one with a parked call with the next answer. A procedure goes on through the answers the model gives
 * meanwhile, so its step ends with its result and keeps its operations together. What comes before an answer goes with
 * its step, what follows the last closed step goes with it.
 */
function wholeSteps(entries: readonly HistoryEntry[]): HistoryEntry[][] {
  const answerCalls = entries.flatMap((entry) =>
    entry.kind === 'model_answer' ? entry.content.toolCalls : [],
  );

  const procedures = new Set(
    answerCalls
      .filter(({ tool, server }) => procedureNameOf(tool, server) !== null)
      .map(({ callId }) => callId),
  );

  const steps: HistoryEntry[][] = [];
  let current: HistoryEntry[] = [];
  let open = new Set<string>();
  let answered = false;

  for (const entry of entries) {
    current.push(entry);

    if (entry.kind === 'model_answer') {
      answered = true;

      open = new Set([
        ...[...open].filter((callId) => procedures.has(callId)),
        ...entry.content.toolCalls.map(({ callId }) => callId),
      ]);
    }
    if (entry.kind === 'tool_result') open.delete(entry.content.callId);
    if (answered && open.size === 0) {
      steps.push(current);
      current = [];
      answered = false;
    }
  }

  if (current.length === 0) return steps;

  const last = steps.pop();
  return [...steps, [...(last ?? []), ...current]];
}

function tokensOf(entries: readonly HistoryEntry[]): number {
  return tokensOfBytes(
    withoutInnerCalls(entries).reduce(
      (sum, entry) => sum + entryBytes(entry),
      0,
    ),
  );
}

/**
 * The tail of a compaction: the longest end of the history the model reads
 * verbatim, in whole steps, that fits a quarter of the room the threshold leaves after the answer room. The last
 * step is always in it, even when larger than the room (then `oversized`), but the summary covers at least one
 * step: with a single step the tail is empty. Only a parked call and its late result can be on different sides.
 */
export function tailBoundary(input: {
  /** The history the step sees, in `seq` order: the own entries and the entries the step writes first. */
  readonly entries: readonly HistoryEntry[];
  readonly threshold: number;
  readonly outputRoom: number;
}): TailBoundary {
  const steps = wholeSteps(ownEntries(input.entries));

  const room = Math.floor(
    (input.threshold - input.outputRoom) / TAIL_SHARE_DIVISOR,
  );

  // The first step always goes to the summary.
  let first = steps.length;

  while (first > 1) {
    const isLast = first === steps.length;
    const withStep = steps.slice(first - 1).flat();
    if (!isLast && tokensOf(withStep) > room) break;

    first -= 1;
  }

  const tail = steps.slice(first).flat();
  const covered = first === 0 ? undefined : steps[first - 1]!.at(-1);
  return {
    throughSeq: covered?.seq ?? input.entries.at(-1)?.seq ?? 0,
    tailEntries: tail.length,
    tailTokens: tokensOf(tail),
    oversized: tail.length > 0 && tokensOf(steps.at(-1)!) > room,
  };
}
