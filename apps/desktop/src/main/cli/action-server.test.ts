import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { expect, it, vi } from 'vitest';

import { openActionServer } from './action-server';
import type { CliAsk, CliReply } from './adapter';

// Catches: an action the program no longer waits for stays open and runs after a late consent.
it('turns a call into a request and withdraws the one the program cancels', async () => {
  const asked: {
    request: CliAsk;
    withdrawn: AbortSignal;
    reply: (reply: CliReply) => void;
  }[] = [];

  const server = openActionServer(
    [
      {
        name: 'plugin__mail__send',
        description: 'Sends a letter',
        argsSchema: { properties: { to: { type: 'string' } } },
      },
    ],
    (request, withdrawn) =>
      new Promise((reply) => asked.push({ request, withdrawn, reply })),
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
  await vi.waitFor(() => expect(asked).toHaveLength(1));

  expect(asked[0].request).toMatchObject({
    kind: 'action',
    action: 'plugin__mail__send',
    args: { to: 'anna' },
  });

  asked[0].reply({ kind: 'action', outcome: 'refused', text: 'Not allowed' });

  expect(await sent).toMatchObject({
    content: [{ type: 'text', text: 'Not allowed' }],
    isError: true,
  });

  const stop = new AbortController();
  const cancelled = call(stop.signal);
  await vi.waitFor(() => expect(asked).toHaveLength(2));
  expect(asked[1].withdrawn.aborted).toBe(false);
  stop.abort();
  await expect(cancelled).rejects.toThrow();
  await vi.waitFor(() => expect(asked[1].withdrawn.aborted).toBe(true));
});
