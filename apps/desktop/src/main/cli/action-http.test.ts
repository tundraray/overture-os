import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { afterEach, expect, it } from 'vitest';

import { createLogger } from '@overture-os/common';

import { openActionHttp, type ActionHttp } from './action-http';
import { openActionServer } from './action-server';

let http: ActionHttp;
afterEach(() => http.close());

// Catches: another program of the computer runs an action; a call the program has given up keeps its card open.
it('serves only the holder of the key and withdraws a cancelled call', async () => {
  const asked = Promise.withResolvers<AbortSignal>();

  const actions = [
    { name: 'create_task', description: '', argsSchema: { type: 'object' } },
  ];

  http = await openActionHttp(
    () =>
      openActionServer(actions, (_request, withdrawn) => {
        asked.resolve(withdrawn);
        return new Promise(() => {});
      }),
    createLogger({ sinks: [], minLevel: 'error' }),
  );

  expect((await fetch(http.url, { method: 'POST' })).status).toBe(401);

  const client = new Client({ name: 'program', version: '1' });

  await client.connect(
    new StreamableHTTPClientTransport(new URL(http.url), {
      requestInit: { headers: http.headers },
    }),
  );

  const cancel = new AbortController();

  const call = client.callTool({ name: 'create_task' }, undefined, {
    signal: cancel.signal,
  });

  call.catch(() => {});
  const withdrawn = await asked.promise;

  const gone = new Promise((resolve) =>
    withdrawn.addEventListener('abort', resolve),
  );

  cancel.abort();
  await gone;
  await client.close();
});
