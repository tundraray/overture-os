import { describe, expect, it } from 'vitest';

import { ApiRequestError } from '@overture-os/client';

import { testTranslator } from '../test-support';

import { delayedActionErrorText, delayRefusedText } from './delayed-errors';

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

// one fixed text per reason; a row that already went shows no error line.
describe('texts of a delayed message', () => {
  it.each<[string, () => string | null, string | null]>([
    [
      'delay refused with RECORD_NOT_FOUND',
      () => delayRefusedText(t, refused(404, 'RECORD_NOT_FOUND'), [CHIP]),
      "Couldn't schedule: agent “Log review” is no longer available to you",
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
