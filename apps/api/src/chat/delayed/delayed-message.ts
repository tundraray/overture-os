import {
  type DelayedMessage,
  DelayedMessageContentSchema,
  SendRefusalSchema,
} from '@overture-os/contracts';
import type { DelayedMessageRow } from '@overture-os/db';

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

/** A row as the conversation's view carries it (composer-context «Отложенное сообщение»). */
export function toDelayedMessage(row: DelayedMessageRow): DelayedMessage {
  return {
    id: row.id,
    ...DelayedMessageContentSchema.parse(row.message),
    sendAt: row.sendAt.toISOString(),
    createdAt: row.createdAt.toISOString(),
    refusal: SendRefusalSchema.nullable().parse(row.refusal),
  };
}
