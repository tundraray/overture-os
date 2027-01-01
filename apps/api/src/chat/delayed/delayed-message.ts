import { z } from 'zod';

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

/** The row as the owner reads it; its mentions stay in the row, for the send. */
export function toDelayedMessage(row: DelayedMessageRow): DelayedMessage {
  const { text, files, tools, screen } = DelayedMessageContentSchema.parse(
    row.message,
  );

  return {
    id: row.id,
    text,
    files,
    tools,
    screen,
    sendAt: row.sendAt.toISOString(),
    refusal: SendRefusalSchema.nullable().parse(row.refusal),
  };
}
