import { describe, expect, it } from 'vitest';

import { ApiRequestError } from '@overture-os/client';
import type { DelayedMessage } from '@overture-os/contracts';

import {
  delayedActionErrorText,
  delayedReasonText,
  delayRefusedText,
} from './delayed-errors';
import { testTranslator } from './test-support';

const t = testTranslator('chat');

const CHIP = { id: 'r1', kind: 'agent', name: 'Log review' } as const;
const of = (
  tools: DelayedMessage['tools'],
  screen: DelayedMessage['screen'] = null,
) => ({ tools, screen });

/** A refusal as `apiRequest` builds it; the body's own text must never reach the screen. */
const refused = (status: number, code: string): ApiRequestError =>
  new ApiRequestError({
    kind: status === 404 ? 'not_found' : 'http',
    method: 'POST',
    path: '/api/threads/t1/delayed',
    status,
    code,
    bodyMessage: 'Raw platform text',
  });

// composer-context DC-14, DC-15, MC-8, MC-9: one fixed text per reason; a row that already went shows no error line.
describe('texts of a delayed message', () => {
  it.each<[string, () => string | null, string | null]>([
    [
      'refusal agent_unavailable names the chip',
      () => delayedReasonText(t, 'agent_unavailable', of([CHIP])),
      'agent “Log review” is no longer available to you',
    ],
    [
      'refusal agent_unavailable of several records names none',
      () =>
        delayedReasonText(
          t,
          'agent_unavailable',
          of([CHIP, { ...CHIP, id: 'r2', name: 'Review' }]),
        ),
      'one of the chosen agents and skills is no longer available to you',
    ],
    [
      'refusal conversation_closed',
      () => delayedReasonText(t, 'conversation_closed', of([CHIP])),
      'the conversation no longer accepts messages',
    ],
    [
      'refusal not_accepted of a message with an open document points at it',
      () =>
        delayedReasonText(
          t,
          'not_accepted',
          of([], { kind: 'document', documentId: 7, version: 3 }),
        ),
      'the open document or file may no longer be available. Send the text again without it',
    ],
    [
      'refusal not_accepted of a message without one',
      () => delayedReasonText(t, 'not_accepted', of([])),
      "the platform didn't accept the message",
    ],
    [
      'delay refused with RECORD_NOT_FOUND',
      () => delayRefusedText(t, refused(404, 'RECORD_NOT_FOUND'), [CHIP]),
      "Couldn't schedule: agent “Log review” is no longer available to you",
    ],
    [
      'send now failed',
      () => delayedActionErrorText(t, 'send', refused(500, 'INTERNAL')),
      "Couldn't send. Try again.",
    ],
    [
      'send now of a row that already went',
      () =>
        delayedActionErrorText(t, 'send', refused(404, 'DELAYED_NOT_FOUND')),
      null,
    ],
  ])('%s', (_, text, expected) => {
    expect(text()).toBe(expected);
  });
});
