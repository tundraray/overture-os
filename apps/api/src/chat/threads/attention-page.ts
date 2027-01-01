import { z } from 'zod';

import {
  ATTENTION_GROUPS,
  type AttentionCounts,
  type ConversationState,
  type ThreadListItem,
} from '@overture-os/contracts';

import {
  compareCodeUnits,
  CursorTimeSchema,
  decodeCursor,
  httpError,
  isUuid,
  pageOf,
} from '../../common';

type AttentionState = (typeof ATTENTION_GROUPS)[number];

/** Position of the last conversation of a page: its group's index, its `stateAt` in ms and its id. */
export type AttentionCursor = { g: number; u: number; i: string };

const AttentionCursorSchema = z.strictObject({
  g: z
    .number()
    .int()
    .min(0)
    .max(ATTENTION_GROUPS.length - 1),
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
  (ATTENTION_GROUPS as readonly (ConversationState | null)[]).includes(state);

/** The position of a conversation in an attention state; such a conversation always has its `stateAt`. */
function positionOf(item: ThreadListItem): AttentionCursor {
  if (!isAttention(item.state) || item.stateAt === null) {
    throw new Error(`Conversation ${item.id} has no attention state time`);
  }

  return {
    g: ATTENTION_GROUPS.indexOf(item.state),
    u: Date.parse(item.stateAt),
    i: item.id,
  };
}

/** Order of the centre: group, then `stateAt` newest first, then id descending (code units). */
function compare(a: AttentionCursor, b: AttentionCursor): number {
  return a.g - b.g || b.u - a.u || compareCodeUnits(b.i, a.i);
}

/**
 * The notification centre over the user's list items: the conversations in the three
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

  const { page, nextCursor } = pageOf(rest, size, ({ position }) => position);

  const count = (state: AttentionState) =>
    sorted.filter(({ item }) => item.state === state).length;

  return {
    threads: page.map(({ item }) => item),
    nextCursor,
    counts: {
      waitingForYou: count('waiting_for_you'),
      newAnswer: count('new_answer'),
      failed: count('failed'),
    },
  };
}
