import { rememberSecret } from '@overture-os/common';

import { maskSentryEvent } from './sentry-mask';

// An obviously fake key; remembered after the mask was created at import, as a key set while the server runs.
const NEW_KEY = 'fake-provider-key-new-0002';
rememberSecret(NEW_KEY);

// A Sentry event carries no later-set key; query params are cut.
describe('maskSentryEvent masks exception texts', () => {
  it.each([
    [
      'a key remembered after the mask was created',
      `call failed: key ${NEW_KEY}`,
      'call failed: key [redacted]',
    ],
    [
      'a failed query with a key in its params',
      `Failed query: select 1\nparams: ${NEW_KEY}`,
      'Failed query: select 1',
    ],
  ])('%s', (_case, value, expected) => {
    const event = maskSentryEvent({ exception: { values: [{ value }] } });
    expect(event.exception.values[0]?.value).toBe(expected);
  });
});
