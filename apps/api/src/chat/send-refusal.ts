import { HttpException } from '@nestjs/common';

import { AgentsError } from '@overture-os/agents';
import type { SendRefusal } from '@overture-os/contracts';
import { RuntimeError } from '@overture-os/runtime';

/** The codes of a send refused because the conversation is missing, deleted or takes no messages. */
const CLOSED_CODES: ReadonlySet<string> = new Set([
  'THREAD_NOT_FOUND',
  'AGENT_NOT_FOUND',
  'TASK_NOT_FOUND',
  'TRAINER_NOT_ACCEPTING',
]);

/** The machine code of a send's error: of `agents`, of `runtime`, or of an API answer (`errorCode`). */
function codeOf(error: unknown): string | undefined {
  if (error instanceof AgentsError || error instanceof RuntimeError) {
    return error.code;
  }
  if (!(error instanceof HttpException)) return undefined;

  const body = error.getResponse();
  return typeof body === 'object' &&
    'errorCode' in body &&
    typeof body.errorCode === 'string'
    ? body.errorCode
    : undefined;
}

/**
 * Why the chat refused a message sent without the user at the screen, from the error of its send: a chosen record out
 * of reach — `agent_unavailable`; a new conversation refused because of the model or its provider —
 * `model_unavailable`; a conversation missing, deleted or taking no messages — `conversation_closed`; anything
 * else — `not_accepted`.
 */
export function refusalOf(error: unknown): SendRefusal {
  if (error instanceof AgentsError && error.refusal !== null) {
    return error.refusal.reason === 'record_unavailable'
      ? 'agent_unavailable'
      : 'model_unavailable';
  }

  const code = codeOf(error);
  if (code === 'RECORD_NOT_FOUND') return 'agent_unavailable';
  if (code !== undefined && CLOSED_CODES.has(code)) {
    return 'conversation_closed';
  }

  return 'not_accepted';
}
