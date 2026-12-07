import { HttpException } from '@nestjs/common';
import { AgentsError } from '@overture-os/agents';
import {
  type DelayedMessage,
  DelayedMessageContentSchema,
  type DelayedRefusal,
  DelayedRefusalSchema,
} from '@overture-os/contracts';
import type { DelayedMessageRow } from '@overture-os/db';
import { RuntimeError } from '@overture-os/runtime';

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

/** The codes of a send refused because the conversation is missing, deleted or takes no messages. */
const CLOSED_CODES: ReadonlySet<string> = new Set([
  'THREAD_NOT_FOUND',
  'AGENT_NOT_FOUND',
  'TASK_NOT_FOUND',
  'TRAINER_NOT_ACCEPTING',
]);

/** The machine code of a send's error: of `agents`, of `runtime`, or of an API answer (`errorCode`). */
function codeOf(error: unknown): string | undefined {
  if (error instanceof AgentsError || error instanceof RuntimeError)
    return error.code;
  if (!(error instanceof HttpException)) return undefined;
  const body = error.getResponse();
  return typeof body === 'object' &&
    'errorCode' in body &&
    typeof body.errorCode === 'string'
    ? body.errorCode
    : undefined;
}

/**
 * The refusal a send's error leaves on the row (KD-7): a chosen record out of reach — `agent_unavailable`; a conversation
 * missing, deleted or taking no messages — `conversation_closed`; anything else — `not_accepted`.
 */
export function refusalOf(error: unknown): DelayedRefusal {
  const code = codeOf(error);
  if (code === 'RECORD_NOT_FOUND') return 'agent_unavailable';
  if (code !== undefined && CLOSED_CODES.has(code))
    return 'conversation_closed';
  return 'not_accepted';
}

/** A row as the conversation's view carries it (composer-context «Отложенное сообщение»). */
export function toDelayedMessage(row: DelayedMessageRow): DelayedMessage {
  return {
    id: row.id,
    ...DelayedMessageContentSchema.parse(row.message),
    sendAt: row.sendAt.toISOString(),
    createdAt: row.createdAt.toISOString(),
    refusal: DelayedRefusalSchema.nullable().parse(row.refusal),
  };
}
