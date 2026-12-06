import { z } from 'zod';
import {
  CursorTimeSchema,
  decodeCursor,
  encodeCursor,
} from '../../common/opaque-cursor';
import { isUuid } from '../../common/is-uuid';
import { httpError } from '../../common/api-error';

/**
 * Position of the last thread of a page: the time the page is ordered by in ms — `updatedAt` in the list, the archive
 * time in the archive (history-organisation KD-3) — and the row's `id`, a uuid.
 */
export type ThreadCursor = { u: number; i: string };

const ThreadCursorSchema = z.strictObject({
  u: CursorTimeSchema,
  i: z.string().refine(isUuid),
});

/** What the list order reads of a thread: its last change and its id. */
export type ListedThread = { updatedAt: Date; id: string };

/** One page of the canonically ordered thread list. */
export type ThreadPage<T extends ListedThread> = {
  threads: T[];
  nextCursor: string | null;
};

type SelectThreadPageInput<T extends ListedThread> = {
  /** The user's threads in the order of `sortThreadsForList`. */
  sorted: T[];
  /** Decoded `nextCursor` of the previous page; absent for the first page. */
  cursor?: ThreadCursor;
  size: number;
};

const toPosition = (thread: ListedThread): ThreadCursor => ({
  u: thread.updatedAt.getTime(),
  i: thread.id,
});

/** Code-unit comparison, the same one `isAfter` uses (not locale-aware). */
const compareIds = (a: string, b: string): number =>
  a < b ? -1 : a > b ? 1 : 0;

/** True when position `t` comes strictly after cursor `c` in the order (updatedAt ms DESC, id DESC). */
const isAfter = (t: ThreadCursor, c: ThreadCursor): boolean =>
  t.u < c.u || (t.u === c.u && t.i < c.i);

/** Opaque cursor of the row `id` of a page ordered by `at`: base64url(`JSON.stringify({ u: at ms, i: id })`). */
export const encodeRowCursor = (at: Date, id: string): string =>
  encodeCursor({ u: at.getTime(), i: id } satisfies ThreadCursor);

/** Opaque cursor of a thread of the list: {@link encodeRowCursor} over its `updatedAt`. */
export const encodeThreadCursor = (thread: ListedThread): string =>
  encodeRowCursor(thread.updatedAt, thread.id);

/** Parses a cursor of `encodeRowCursor`; anything else, a position without a row id included → 400 `INVALID_CURSOR`. */
export const decodeThreadCursor = (cursor: string): ThreadCursor =>
  decodeCursor(cursor, ThreadCursorSchema, () => httpError('INVALID_CURSOR'));

/** A copy of `threads` in the canonical list order: `updatedAt` (ms) DESC, then `id` DESC. */
export const sortThreadsForList = <T extends ListedThread>(threads: T[]): T[] =>
  threads.toSorted(
    (a, b) =>
      b.updatedAt.getTime() - a.updatedAt.getTime() || compareIds(b.id, a.id),
  );

/**
 * Keyset page: the first `size` threads strictly after `cursor` (from the
 * start without it). A thread whose `updatedAt` moved above the cursor during
 * a traversal lands before it and is not returned again (AC-13.2a).
 * `nextCursor` is `null` when no thread follows the page.
 */
export const selectThreadPage = <T extends ListedThread>({
  sorted,
  cursor,
  size,
}: SelectThreadPageInput<T>): ThreadPage<T> => {
  const start =
    cursor === undefined
      ? 0
      : sorted.findIndex((thread) => isAfter(toPosition(thread), cursor));
  if (start === -1) return { threads: [], nextCursor: null };
  const threads = sorted.slice(start, start + size);
  const hasMore = start + size < sorted.length;
  const last = threads.at(-1);
  return {
    threads,
    nextCursor: hasMore && last ? encodeThreadCursor(last) : null,
  };
};
