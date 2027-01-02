import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { afterEach, expect, it } from 'vitest';

import { silentLogger } from '@overture-os/common/testing';

import { openActionHttp, type ActionHttp } from './action-http';
import { openActionServer } from './action-server';

let http: ActionHttp;
afterEach(() => http.close());

// Catches: another program of the computer runs an action; an action the program has given up works on.
it('serves only the holder of the key and stops a cancelled call', async () => {
  const asked = Promise.withResolvers<AbortSignal>();

  const actions = [
    {
      name: 'create_task',
      description: '',
      argsSchema: { type: 'object' },
      timeoutSeconds: 10,
      action: { plugin: { key: 'board', name: 'Board' }, title: 'Create' },
    },
  ];

  http = await openActionHttp(
    () =>
      openActionServer(actions, (_action, _args, cancelled) => {
        asked.resolve(cancelled);
        return new Promise(() => {});
      }),
    silentLogger,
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
