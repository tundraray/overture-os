import type { SessionPatch } from '@overture-os/db';

/**
 * The patches of the named transitions of a session row (`Sessions`): each builds exactly the fields its
 * transition writes; a patch a step built itself (the prelude's, an answer's) is written as built.
 */

/** An `interrupt` and no other message: marked "interrupted", the turn counter reset (KD-3). */
export function interruptedPatch(prelude: SessionPatch): SessionPatch {
  return { ...prelude, interrupted: true, turns: 0 };
}

/** The agent failed (DC-1): closed, the turn counter reset, the overflow mark cleared. */
export function failedPatch(patch: SessionPatch): SessionPatch {
  return { ...patch, turns: 0, closed: true, overflowed: false };
}

/** A provider overflow (runtime-fixes KD-5): the overflow mark set, by which the next step compacts. */
export function overflowedPatch(patch: SessionPatch): SessionPatch {
  return { ...patch, overflowed: true };
}

/** The step's debt written before the model call (runtime-fixes KD-1): the prelude's fields and the turn counter. */
export function turnPreparedPatch(
  base: SessionPatch,
  turns: number,
): SessionPatch {
  return { ...base, turns };
}

/** A compaction written (context-compaction KD-7): no input size until the next call, the overflow mark cleared. */
export function compactedPatch(
  prelude: SessionPatch | undefined,
  turns: number,
): SessionPatch {
  return { ...prelude, turns, lastInputTokens: null, overflowed: false };
}

/** A summary not taken (context-compaction KD-7): `last_input_tokens` stays, the overflow mark is cleared. */
export function compactionFailedPatch(patch: SessionPatch): SessionPatch {
  return { ...patch, overflowed: false };
}

/** Where a fork's history comes from and the entry it is read through (create-and-test KD-3, read-marks). */
export interface ForkMark {
  /** Absent for a history loaded from an export file (history-organisation KD-6). */
  readonly forkedFromId?: string;
  readonly forkedThroughSeq: number;
  readonly seenThroughSeq: number;
  /** The source's input size, for a fork that copied the history; absent for one that copied nothing. */
  readonly lastInputTokens?: number | null;
}

/** The fork's mark (`ForkMark`). */
export function forkMarkPatch(mark: ForkMark): SessionPatch {
  return { ...mark };
}

/** A copy of the source's hand mark of the title (read-marks): a title typed by hand stays protected. */
export function titleMarkPatch(titleSetByHand: boolean): SessionPatch {
  return { titleSetByHand };
}
