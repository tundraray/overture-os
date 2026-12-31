import { http, HttpResponse } from 'msw';
import { expect, it, vi } from 'vitest';

import { threadSummary } from '@overture-os/contracts/testing';

import { createShellStatusStore } from './shell-status-store';
import { server } from './test-setup';
import { threadsApiClient } from './threads-api-client';
import { createTitleStream } from './title-stream';

it('emits the title that comes after a change without one, and waits for it until then', async () => {
  let title: string | null = null;
  let reads = 0;

  server.use(
    http.get('http://api.test/api/threads/t-1', () => {
      reads += 1;
      return HttpResponse.json(threadSummary({ id: 't-1', title }));
    }),
  );

  let changeSummary = (): void => {};
  const status = createShellStatusStore();

  const reader = createTitleStream('t-1', {
    api: threadsApiClient,
    live: {
      onChange: (_filter, listener) => {
        changeSummary = () => listener({ threadId: 't-1', kind: 'summary' });
        return () => {};
      },
    },
    status,
    logger: { warn: () => {} },
  }).getReader();

  await vi.waitFor(() => expect(reads).toBe(1));
  changeSummary();
  await vi.waitFor(() => expect(reads).toBe(2));
  expect(status.getState().titleWaiting).toEqual({ 't-1': true });

  title = 'Trip plan';
  changeSummary();

  let text = '';

  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value.type === 'text-delta') text += value.textDelta;
  }

  expect(text).toBe('Trip plan');
  expect(status.getState().titleWaiting).toEqual({});
});
