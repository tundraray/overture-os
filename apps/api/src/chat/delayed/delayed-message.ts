import { z } from 'zod';

import type { ShownMessages } from '@overture-os/agents';
import {
  DelayedMessageContentSchema,
  SendRefusalSchema,
  type DelayedMessage,
} from '@overture-os/contracts';
import type { DelayedMessageRow } from '@overture-os/db';

/** The stored message with the computer it was written on, which no answer to a client holds. */
export const StoredDelayedMessageSchema = DelayedMessageContentSchema.extend({
  installationId: z.uuid().nullable(),
});

/** Who claims a row: the pass at its term, or the user's «send now». */
export type ClaimSource = 'pass' | 'now';

/**
 * Whether a claim sends the row it held (composer-context Invariant 2): a row that is gone is never sent, and a row
 * with a refusal is sent only by «send now» — the pass leaves it.
 */
export function claimSends(
  source: ClaimSource,
  held: Pick<DelayedMessageRow, 'refusal'> | undefined,
): boolean {
  if (held === undefined) return false;

  return source === 'now' || held.refusal === null;
}

/**
 * The rows as the owner reads them (composer-context «Отложенное сообщение»): a mention of a conversation whose project is
 * closed to him, or of its document, names nothing. The row keeps the reference for the send.
 */
export async function shownDelayed(
  shownMessages: ShownMessages,
  ownerId: string,
  rows: readonly DelayedMessageRow[],
): Promise<DelayedMessage[]> {
  const messages = rows.map((row) => ({
    id: row.id,
    ...DelayedMessageContentSchema.parse(row.message),
    sendAt: row.sendAt.toISOString(),
    createdAt: row.createdAt.toISOString(),
    refusal: SendRefusalSchema.nullable().parse(row.refusal),
  }));

  const shown = await shownMessages.refs(
    ownerId,
    messages.flatMap(({ mentions }) => mentions),
  );

  return messages.map((message) => ({
    ...message,
    mentions: message.mentions.map(shown),
  }));
}
