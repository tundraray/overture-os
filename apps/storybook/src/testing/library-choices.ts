import { http, HttpResponse } from 'msw';

import type { LibraryChoices } from '@overture-os/contracts';

/** What the author of a record may choose in its editor. */
export const choicesHandler = http.get('/api/library/choices', () =>
  HttpResponse.json({
    servers: ['logs', 'jira', 'docs', 'sentry'],
    defaultModel: 'anthropic/claude-haiku-4-5',
    defaultMaxTurns: 20,
  } satisfies LibraryChoices),
);
