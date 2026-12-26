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

/** Opaque cursor of the row `id` of a page ordered by `at`: base64url(`JSON.stringify({ u: at ms, i: id })`). */
export const encodeRowCursor = (at: Date, id: string): string =>
  encodeCursor({ u: at.getTime(), i: id } satisfies ThreadCursor);

/** Parses a cursor of `encodeRowCursor`; anything else, a position without a row id included → 400 `INVALID_CURSOR`. */
export const decodeThreadCursor = (cursor: string): ThreadCursor =>
  decodeCursor(cursor, ThreadCursorSchema, () => httpError('INVALID_CURSOR'));
