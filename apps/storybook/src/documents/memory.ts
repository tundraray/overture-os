import { http, HttpResponse } from 'msw';

import type { MemoryHistoryView } from '@overture-os/contracts';

import { ANNA } from '../testing/people';

export const MEMORY_HISTORY: MemoryHistoryView = {
  description: 'Where the payment logs are',
  versions: [
    {
      version: 3,
      kind: 'changed',
      text: 'The payment logs are in the index billing-api-*, the errors of the gateway carry the code 504.',
      changedAt: '2026-11-20T14:32:00.000Z',
      changedBy: null,
    },
    {
      version: 2,
      kind: 'changed',
      text: 'The payment logs are in billing-api, the errors carry the code 500.',
      changedAt: '2026-11-15T10:00:00.000Z',
      changedBy: ANNA.name,
    },
    {
      version: 1,
      kind: 'created',
      text: 'The payment logs are in billing-api.',
      changedAt: '2026-11-12T09:10:00.000Z',
      changedBy: null,
    },
  ],
};

export const memoryHistoryHandler = http.get(
  '/api/memory/:memoryId/history',
  () => HttpResponse.json(MEMORY_HISTORY),
);
