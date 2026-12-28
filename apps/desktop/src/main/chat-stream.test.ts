import { expect, it, vi } from 'vitest';
import type { LiveEvent } from '@overture-os/contracts';
import { createLogger } from '@overture-os/common';
import { watchThread } from './chat-stream';

// Catches: one unreadable frame takes the whole stream down, so Desktop reconnects without end; or a lost change
// leaves the conversation stale.
it('drops an unreadable frame, keeps the stream and rereads after a lost change', async () => {
  const frames = [
    ['ready', '{}'],
    ['delta', 'not json'],
    ['unheard_of', '{}'],
    ['change', '{"kind":"unheard_of"}'],
    ['ping', '{}'],
  ].map(([event, data]) => `event: ${event}\ndata: ${data}\n\n`);
  const body = new ReadableStream<Uint8Array>({
    start: (controller) =>
      controller.enqueue(new TextEncoder().encode(frames.join(''))),
  });
  const delivered: LiveEvent[] = [];
  const dropped: unknown[] = [];
  const disconnected = vi.fn();
  const logger = createLogger({
    sinks: [{ write: ({ fields }) => dropped.push(fields.eventType) }],
    minLevel: 'warn',
  });

  await watchThread(
    body,
    new AbortController().signal,
    (event) => delivered.push(event),
    disconnected,
    logger,
  );

  await vi.waitFor(() =>
    expect(delivered.map(({ type }) => type)).toEqual([
      'ready',
      'ready',
      'ping',
    ]),
  );
  expect(dropped).toEqual(['delta', 'unheard_of', 'change']);
  expect(disconnected).not.toHaveBeenCalled();
});
