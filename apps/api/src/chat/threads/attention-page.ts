import { z } from 'zod';
import type {
  AttentionCounts,
  ConversationState,
  ThreadListItem,
} from '@overture-os/contracts';
import {
  CursorTimeSchema,
  decodeCursor,
  encodeCursor,
} from '../../common/opaque-cursor';
import { isUuid } from '../../common/is-uuid';
import { httpError } from '../../common/api-error';

/** The groups of the notification centre in their order (attention-push KD-1). */
const GROUPS = ['waiting_for_you', 'new_answer', 'failed'] as const;
type AttentionState = (typeof GROUPS)[number];

/** Position of the last conversation of a page: its group's index, its `stateAt` in ms and its id. */
export type AttentionCursor = { g: number; u: number; i: string };

const AttentionCursorSchema = z.strictObject({
  g: z
    .number()
    .int()
    .min(0)
    .max(GROUPS.length - 1),
  u: CursorTimeSchema,
  i: z.string().refine(isUuid),
});

/** Parses a cursor of {@link attentionPage}; anything else → 400 `INVALID_CURSOR`. */
export const decodeAttentionCursor = (cursor: string): AttentionCursor =>
  decodeCursor(cursor, AttentionCursorSchema, () =>
    httpError('INVALID_CURSOR'),
  );

/** One page of the notification centre and the counts of its groups over every page. */
export interface AttentionPage {
  readonly threads: ThreadListItem[];
  readonly nextCursor: string | null;
  readonly counts: AttentionCounts;
}

const isAttention = (
  state: ConversationState | null,
): state is AttentionState =>
  (GROUPS as readonly (ConversationState | null)[]).includes(state);

/** The position of a conversation in an attention state; such a conversation always has its `stateAt`. */
function positionOf(item: ThreadListItem): AttentionCursor {
  if (!isAttention(item.state) || item.stateAt === null)
    throw new Error(`Conversation ${item.id} has no attention state time`);
  return {
    g: GROUPS.indexOf(item.state),
    u: Date.parse(item.stateAt),
    i: item.id,
  };
}

/** Order of the centre: group, then `stateAt` newest first, then id descending (code units). */
function compare(a: AttentionCursor, b: AttentionCursor): number {
  return a.g - b.g || b.u - a.u || (a.i < b.i ? 1 : a.i > b.i ? -1 : 0);
}

/**
 * The notification centre over the employee's list items (attention-push KD-1): the conversations in the three
 * attention states, ordered by group and newest `stateAt`, the `size` after `cursor` (from the start without it), and
 * the counts of each group over all of them.
 */
export function attentionPage(
  items: readonly ThreadListItem[],
  cursor: AttentionCursor | undefined,
  size: number,
): AttentionPage {
  const sorted = items
    .filter((item) => isAttention(item.state))
    .map((item) => ({ item, position: positionOf(item) }))
    .sort((a, b) => compare(a.position, b.position));
  const rest =
    cursor === undefined
      ? sorted
      : sorted.filter(({ position }) => compare(position, cursor) > 0);
  const page = rest.slice(0, size);
  const last = page.at(-1);
  const count = (state: AttentionState) =>
    sorted.filter(({ item }) => item.state === state).length;
  return {
    threads: page.map(({ item }) => item),
    nextCursor:
      rest.length > size && last !== undefined
        ? encodeCursor(last.position)
        : null,
    counts: {
      waitingForYou: count('waiting_for_you'),
      newAnswer: count('new_answer'),
      failed: count('failed'),
    },
  };
}
