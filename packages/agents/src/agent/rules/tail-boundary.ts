import { tokensOfBytes } from '../../model/token-estimate';
import {
  type HistoryEntry,
  withoutCallsOf,
} from '../../session/history-entries';
import { entryBytes } from './compaction-rules';

/** The tail's share of the room the threshold leaves the history after the answer room: a quarter (context-compaction KD-5). */
const TAIL_SHARE_DIVISOR = 4;

/** Where a compaction cuts the history it sees (context-compaction KD-5). */
export interface TailBoundary {
  /** `seq` of the last entry the summary covers; the entries after it and before the compaction entry are the tail. */
  readonly throughSeq: number;
  /** The tail's entries. */
  readonly tailEntries: number;
  /** The tail's tokens by the request estimate (KD-2). */
  readonly tailTokens: number;
  /** The tail's last step alone is larger than its room: its long tool results go by their preview (AC-03.3). */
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
 * The entries in whole steps: a step ends when every call of its model answer and every press of a button before it
 * has its result, an answer without calls at once; what comes before an answer goes with its step, what follows the last
 * closed step goes with it.
 */
function wholeSteps(entries: readonly HistoryEntry[]): HistoryEntry[][] {
  const steps: HistoryEntry[][] = [];
  let current: HistoryEntry[] = [];
  const open = new Set<string>();
  let answered = false;
  for (const entry of entries) {
    current.push(entry);
    if (entry.kind === 'model_answer') {
      answered = true;
      for (const { callId } of entry.content.toolCalls) open.add(callId);
    }
    if (entry.kind === 'action_call') open.add(entry.content.call.callId);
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
    withoutCallsOf(entries, 'procedure_operation').reduce(
      (sum, entry) => sum + entryBytes(entry),
      0,
    ),
  );
}

/**
 * The tail of a compaction (context-compaction KD-5, AC-03.2): the longest end of the history the model reads
 * verbatim, in whole steps, that fits a quarter of the room the threshold leaves after the answer room. The last
 * step is always in it, even when larger than the room (then `oversized`), but the summary covers at least one
 * step: with a single step the tail is empty. A call and its result are never on different sides.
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
