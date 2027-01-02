import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { expect, it, vi } from 'vitest';

import { openActionServer } from './action-server';
import type { CallResult } from './adapter';

// Catches: an action the program no longer waits for works on, or the program takes a failed one for a success.
it('gives the program what an action gave and stops the one it cancels', async () => {
  const called: {
    args: Record<string, unknown>;
    cancelled: AbortSignal;
    end: (result: CallResult) => void;
  }[] = [];

  const server = openActionServer(
    [
      {
        name: 'plugin__mail__send',
        description: 'Sends a letter',
        argsSchema: { properties: { to: { type: 'string' } } },
        timeoutSeconds: 10,
        action: { plugin: { key: 'mail', name: 'Mail' }, title: 'Send' },
      },
    ],
    (_action, args, cancelled) =>
      new Promise((end) => called.push({ args, cancelled, end })),
  );

  const [here, there] = InMemoryTransport.createLinkedPair();
  await server.connect(there);
  const client = new Client({ name: 'cli', version: '1' });
  await client.connect(here);

  const call = (signal?: AbortSignal) =>
    client.callTool(
      { name: 'plugin__mail__send', arguments: { to: 'anna' } },
      undefined,
      { signal },
    );

  const sent = call();
  await vi.waitFor(() => expect(called).toHaveLength(1));
  expect(called[0].args).toEqual({ to: 'anna' });
  called[0].end({ outcome: 'error', text: 'No such address', cut: false });

  expect(await sent).toMatchObject({
    content: [{ type: 'text', text: 'No such address' }],
    isError: true,
  });

  const stop = new AbortController();
  const given = call(stop.signal);
  await vi.waitFor(() => expect(called).toHaveLength(2));
  expect(called[1].cancelled.aborted).toBe(false);
  stop.abort();
  await expect(given).rejects.toThrow();
  await vi.waitFor(() => expect(called[1].cancelled.aborted).toBe(true));
});
