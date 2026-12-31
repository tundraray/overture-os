import { z } from 'zod';

import { httpError } from '../../common/api-error';
import { isUuid } from '../../common/is-uuid';
import { CursorTimeSchema, decodeCursor } from '../../common/opaque-cursor';

/**
 * Position of the last thread of a page: the time the page is ordered by in ms — `updatedAt` in the list, the archive
 * time in the archive — and the row's `id`, a uuid.
 */
export type ThreadCursor = { u: number; i: string };

const ThreadCursorSchema = z.strictObject({
  u: CursorTimeSchema,
  i: z.string().refine(isUuid),
});

/** The cursor position of the row `id` of a page ordered by `at`. */
export const threadPosition = (at: Date, id: string): ThreadCursor => ({
  u: at.getTime(),
  i: id,
});

/** Parses a cursor of a {@link threadPosition}; anything else, a position without a row id included → 400 `INVALID_CURSOR`. */
export const decodeThreadCursor = (cursor: string): ThreadCursor =>
  decodeCursor(cursor, ThreadCursorSchema, () => httpError('INVALID_CURSOR'));
