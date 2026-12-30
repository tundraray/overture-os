import {
  CompactionFailureReasonSchema,
  HistoryEventSchema,
  type CompactionFailureReason,
} from '@overture-os/contracts';

import type { ModelAnswer } from '../../model/model-client';
import { previewCharsOf, resultText } from '../../model/provider-messages';
import { tokensOfBytes, utf8Bytes } from '../../model/token-estimate';
import type { NewHistoryEntry } from '../../session/history';
import {
  withoutInnerCalls,
  type HistoryEntry,
  type RequestStart,
} from '../../session/history-entries';

import { startText } from './request-start';

/** The compaction threshold, in tenths of the model's context window (context-window KD-3): 90%. */
const THRESHOLD_TENTHS_OF_WINDOW = 9;

/** The compaction threshold of a model with no context window (context-window KD-3). */
const THRESHOLD_WITHOUT_WINDOW = 200_000;

/** Failed compactions in a row the agent survives; the next one ends it (context-compaction KD-7, AC-05.2). */
const FAILURES_IN_A_ROW_ALLOWED = 2;

/**
 * The compaction threshold of a model (context-window KD-3): 90% of its context window rounded up to a whole
 * token, or 200 000 tokens when the model has no window. Integer arithmetic keeps `0.9 * 70` from becoming
 * 63.000…01.
 */
export function compactionThreshold(window: number | null): number {
  return window === null
    ? THRESHOLD_WITHOUT_WINDOW
    : Math.ceil((window * THRESHOLD_TENTHS_OF_WINDOW) / 10);
}

/** What the step's choice reads of the history the model sees (context-compaction KD-1, KD-7). */
export interface HistoryFacts {
  /**
   * A compaction entry with only events and platform messages after it: no work came after the summary (no answer,
   * no delivered message, no child report, no notice), so a second compaction would free no room.
   */
  readonly nothingNewSinceCompaction: boolean;
  /** A `compaction_failed` event after the last model answer; a manual one does not count (KD-9). */
  readonly failedSinceAnswer: boolean;
  /** `compaction_failed` events after the last compaction entry, manual ones aside: the failures in a row. */
  readonly failuresSinceCompaction: number;
}

/** A failed compaction the facts count: a manual one is in none of them (context-compaction KD-9). */
function isCompactionFailure(entry: HistoryEntry): boolean {
  return (
    entry.kind === 'event' &&
    entry.content.event === HistoryEventSchema.enum.compaction_failed &&
    entry.content.manual !== true
  );
}

/** The facts of the agent's own entries, in `seq` order. */
export function historyFacts(entries: readonly HistoryEntry[]): HistoryFacts {
  const lastAnswer = entries.findLastIndex(
    (entry) => entry.kind === 'model_answer',
  );
  const lastCompaction = entries.findLastIndex(
    (entry) => entry.kind === 'compaction',
  );
  return {
    nothingNewSinceCompaction:
      lastCompaction >= 0 &&
      entries
        .slice(lastCompaction + 1)
        .every(
          (entry) =>
            entry.kind === 'event' || entry.kind === 'platform_message',
        ),
    failedSinceAnswer: entries.slice(lastAnswer + 1).some(isCompactionFailure),
    failuresSinceCompaction: entries
      .slice(lastCompaction + 1)
      .filter(isCompactionFailure).length,
  };
}

/** The UTF-8 bytes of an entry as the estimate counts it: its content as JSON, as the cost journal does (KD-2). */
export function entryBytes(entry: Pick<NewHistoryEntry, 'content'>): number {
  return utf8Bytes(JSON.stringify(entry.content));
}

function isStored(entry: NewHistoryEntry): entry is HistoryEntry {
  return 'seq' in entry;
}

/**
 * An entry as the call shows it: a tool result of the last compaction's tail by its preview, by the rule the
 * message builder applies (`previewCharsOf`, context-compaction KD-5, AC-03.3).
 */
function shownEntry(
  entry: NewHistoryEntry,
  previewChars: (entry: HistoryEntry) => number | undefined,
): Pick<NewHistoryEntry, 'content'> {
  if (
    !isStored(entry) ||
    entry.kind !== 'tool_result' ||
    entry.content.text === null
  )
    return entry;
  return {
    content: {
      ...entry.content,
      text: resultText(entry.content.text, previewChars(entry)),
    },
  };
}

/** The UTF-8 bytes of the start: its text and the tools no result of the history describes. */
function startBytes(start: RequestStart): number {
  return start.tools
    .filter(({ loaded }) => !loaded)
    .reduce(
      (sum, { name, description, schema }) =>
        sum + utf8Bytes(name + description + schema),
      utf8Bytes(startText(start)),
    );
}

/**
 * The tokens of the request the step is about to send, with the room for its answer (context-compaction KD-2):
 * the provider's count of the last call plus the UTF-8 bytes of every entry from that call's answer on — the
 * step's own entries included — or, with no count (a new session, after a compaction), the bytes of every entry
 * the model reads, the tail's tool results by the preview the call shows them by (KD-5), and of the start of the
 * request: its text and its ordinary tools. A loaded tool is counted once, in the result that opened it.
 */
export function requestEstimate(input: {
  readonly lastInputTokens: number | null;
  /** The entries the model reads, in order: the fork prefix, the own history, the step's own entries. */
  readonly entries: readonly NewHistoryEntry[];
  /** The start the call goes with; the provider's count holds it already. */
  readonly start: RequestStart;
  /** The answer limit the call goes with (KD-3). */
  readonly outputRoom: number;
}): number {
  const { lastInputTokens, start, outputRoom } = input;
  const entries = withoutInnerCalls(input.entries);
  const since =
    lastInputTokens === null
      ? 0
      : Math.max(
          entries.findLastIndex((entry) => entry.kind === 'model_answer'),
          0,
        );
  const previewChars = previewCharsOf({ entries: entries.filter(isStored) });
  const bytes = entries
    .slice(since)
    .reduce(
      (sum, entry) => sum + entryBytes(shownEntry(entry, previewChars)),
      lastInputTokens === null ? startBytes(start) : 0,
    );
  return (lastInputTokens ?? 0) + tokensOfBytes(bytes) + outputRoom;
}

/** The work of a step with no open call: a model call, a compaction, or the `context_overflow` failure. */
export type StepWork = 'model' | 'compaction' | 'overflow';

/**
 * The work of a step with no open call (context-compaction KD-1, «Как шаг выбирает работу»), by four questions in
 * order: a compaction with nothing new after it but events and platform messages and still no room (the request at the threshold, or an
 * overflow after it) fails — entries added since (an answer, a delivered message, a child report, a notice) compact
 * again; an overflow mark compacts (a compaction clears the mark, so a set one is an overflow after the last
 * compaction); a request below the threshold calls the model; a failed compaction since the last answer leaves
 * the next call on the whole history; otherwise the step compacts.
 */
export function stepWork(
  input: {
    readonly estimate: number;
    readonly threshold: number;
    readonly overflowed: boolean;
  } & Pick<HistoryFacts, 'nothingNewSinceCompaction' | 'failedSinceAnswer'>,
): StepWork {
  const atThreshold = input.estimate >= input.threshold;
  if (input.nothingNewSinceCompaction && (atThreshold || input.overflowed))
    return 'overflow';
  if (input.overflowed) return 'compaction';
  if (!atThreshold) return 'model';
  if (input.failedSinceAnswer) return 'model';
  return 'compaction';
}

/** The request a compaction asks its summary by. */
export type SummaryRequest = 'ordinary' | 'separate';

/**
 * The request the summary is asked by. `ordinary` — the model step's own, with the request for a summary at its end,
 * so the provider reads the history from its cache. `separate` — a shorter one, for a request that overflowed or that
 * the window has no room for; a model without a window has no such limit.
 */
export function summaryRequestOf(input: {
  /** The estimate of the step's request, the answer room included. */
  readonly estimate: number;
  /** The tokens of the request for a summary. */
  readonly askTokens: number;
  readonly window: number | null;
  readonly overflowed: boolean;
}): SummaryRequest {
  const { estimate, askTokens, window, overflowed } = input;
  const fits = window === null || estimate + askTokens <= window;
  return !overflowed && fits ? 'ordinary' : 'separate';
}

/**
 * Why a summary may not replace the history; `null` — it may. A cut-off one would replace the history with a part of
 * itself.
 */
export function summaryFailure({
  text,
  cutOff,
}: Pick<ModelAnswer, 'text' | 'cutOff'>): CompactionFailureReason | null {
  const { empty_summary: emptySummary, call_failed: callFailed } =
    CompactionFailureReasonSchema.enum;
  if (text.trim() === '') return emptySummary;
  return cutOff ? callFailed : null;
}

/**
 * What a failed compaction ends in (context-compaction KD-7, Flow 2): its event only, or its event and the agent's
 * `compaction_failed` failure — on the third failure in a row and on any failure of a forced compaction.
 */
export function compactionFailureOutcome(input: {
  /** The failures in a row before this one. */
  readonly failuresSinceCompaction: number;
  /** The compaction runs on the overflow mark. */
  readonly forced: boolean;
}): 'event' | 'fail' {
  return input.forced ||
    input.failuresSinceCompaction >= FAILURES_IN_A_ROW_ALLOWED
    ? 'fail'
    : 'event';
}
