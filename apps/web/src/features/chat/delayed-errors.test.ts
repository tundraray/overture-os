import { describe, expect, it } from 'vitest';
import { ApiRequestError } from '@/lib/api/api-request';
import { testTranslator } from '@/test/intl';
import {
  delayRefusedText,
  delayedActionErrorText,
  delayedReasonText,
} from './delayed-errors';

const t = testTranslator('chat');

const CHIP = { id: 'r1', kind: 'agent', name: 'Log review' } as const;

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
      () => delayedReasonText(t, 'agent_unavailable', [CHIP]),
      'agent “Log review” is no longer available to you',
    ],
    [
      'refusal agent_unavailable of several records names none',
      () =>
        delayedReasonText(t, 'agent_unavailable', [
          CHIP,
          { ...CHIP, id: 'r2', name: 'Review' },
        ]),
      'one of the chosen agents and skills is no longer available to you',
    ],
    [
      'refusal conversation_closed',
      () => delayedReasonText(t, 'conversation_closed', [CHIP]),
      'the conversation no longer accepts messages',
    ],
    [
      'refusal not_accepted',
      () => delayedReasonText(t, 'not_accepted', []),
      "the platform didn't accept the message",
    ],
    [
      'delay refused with RECORD_NOT_FOUND',
      () => delayRefusedText(t, refused(404, 'RECORD_NOT_FOUND'), [CHIP]),
      "Couldn't schedule: agent “Log review” is no longer available to you",
    ],
    [
      'delay refused with THREAD_NOT_FOUND',
      () => delayRefusedText(t, refused(404, 'THREAD_NOT_FOUND'), []),
      "Couldn't schedule: the conversation no longer accepts messages",
    ],
    [
      'delay refused with FILE_NOT_FOUND',
      () => delayRefusedText(t, refused(404, 'FILE_NOT_FOUND'), []),
      "Couldn't schedule: the platform didn't accept the message",
    ],
    [
      'delay refused with VALIDATION_FAILED',
      () => delayRefusedText(t, refused(400, 'VALIDATION_FAILED'), [CHIP]),
      "Couldn't schedule: the platform didn't accept the message",
    ],
    [
      'send now failed',
      () => delayedActionErrorText(t, 'send', refused(500, 'INTERNAL')),
      "Couldn't send. Try again.",
    ],
    [
      'delete failed',
      () => delayedActionErrorText(t, 'delete', refused(500, 'INTERNAL')),
      "Couldn't delete. Try again.",
    ],
    [
      'send now of a row that already went',
      () =>
        delayedActionErrorText(t, 'send', refused(404, 'DELAYED_NOT_FOUND')),
      null,
    ],
    [
      'delete of a row that already went',
      () =>
        delayedActionErrorText(t, 'delete', refused(404, 'DELAYED_NOT_FOUND')),
      null,
    ],
  ])('%s', (_, text, expected) => {
    expect(text()).toBe(expected);
  });
});
