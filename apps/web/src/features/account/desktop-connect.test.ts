import { http, HttpResponse } from 'msw';
import { beforeEach, expect, it } from 'vitest';

import type { DesktopMcpReturn, McpConnectReturn } from '@overture-os/client';
import { currentUser } from '@overture-os/contracts/testing';

import { server } from '@/test/msw-server';

import {
  desktopConnectAddress,
  desktopReturnAddress,
  rememberDesktopConnect,
  takeDesktopConnect,
} from './desktop-connect';

const ANNA = '00000000-0000-4000-8000-000000000001';
const BORIS = '00000000-0000-4000-8000-000000000002';
const LISTENER = { port: 4098, state: 'A'.repeat(43) };

const CARD: DesktopMcpReturn = {
  from: 'card',
  threadId: 'thread',
  decisionId: 'connect',
  server: 'backoffice',
  userId: ANNA,
  ...LISTENER,
};

const ACCOUNT: DesktopMcpReturn = {
  from: 'account',
  server: 'backoffice',
  userId: ANNA,
  ...LISTENER,
};

const desktopAnswer = (outcome: 'connected' | 'failed') =>
  `http://127.0.0.1:4098/mcp-connected?state=${LISTENER.state}&outcome=${outcome}`;

const CONNECTED: McpConnectReturn = { kind: 'connected', server: 'backoffice' };
const FAILED: McpConnectReturn = { kind: 'failed', server: 'backoffice' };
const NO_SERVER: McpConnectReturn = { kind: 'failed', server: null };

beforeEach(() => sessionStorage.clear());

const signIn = (id: string) =>
  server.use(
    http.get('http://api.test/api/auth/me', () =>
      HttpResponse.json(currentUser({ id })),
    ),
  );

// Catches: Desktop waits for a sign-in that has ended in the browser, or takes the outcome of another one, or of the
// employee who has signed in to the browser since.
it.each([
  { request: ACCOUNT, path: '/account', outcome: CONNECTED, to: 'connected' },
  {
    request: ACCOUNT,
    path: '/account',
    outcome: CONNECTED,
    signedIn: BORIS,
    to: null,
  },
  { request: CARD, path: '/account', outcome: NO_SERVER, to: 'failed' },
  { request: CARD, path: '/account', outcome: CONNECTED, to: 'connected' },
  {
    request: CARD,
    path: '/account',
    outcome: CONNECTED,
    signedIn: BORIS,
    to: null,
  },
  { request: CARD, path: '/chat/thread', outcome: FAILED, to: 'failed' },
  { request: CARD, path: '/chat/other', outcome: FAILED, to: null },
  { request: ACCOUNT, path: '/chat/thread', outcome: CONNECTED, to: null },
  {
    request: ACCOUNT,
    path: '/account',
    outcome: { kind: 'connected', server: 'other' },
    to: null,
  },
] as const)(
  'a $request.from sign-in with $outcome.kind of $outcome.server on $path, signed in $signedIn, answers Desktop: $to',
  async ({ request, path, outcome, to, ...row }) => {
    signIn(row.signedIn ?? ANNA);
    rememberDesktopConnect(request);

    const taken = takeDesktopConnect(path, outcome);

    const address =
      taken === null ? null : await desktopReturnAddress(taken, outcome.kind);

    expect(address).toBe(to === null ? null : desktopAnswer(to));
    // A taken request is over: the next outcome in this tab is the page's own.
    if (taken !== null) expect(takeDesktopConnect(path, outcome)).toBeNull();
  },
);

// Catches: the account of the employee signed in to the browser is connected instead of the one in Desktop.
it.each([
  { signedIn: ANNA, address: '/api/mcp/connections/backoffice/connect' },
  { signedIn: BORIS, address: desktopAnswer('failed') },
])('with $signedIn in the browser goes to $address', async (row) => {
  signIn(row.signedIn);

  expect(await desktopConnectAddress(ACCOUNT)).toBe(row.address);
});
