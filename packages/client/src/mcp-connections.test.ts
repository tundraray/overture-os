import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';

import type { McpConnection } from '@overture-os/contracts';

import { createMcpConnectionsStore } from './mcp-connections';
import { server } from './test-setup';

const API = 'http://api.test';

const JIRA = {
  server: 'jira',
  url: 'https://jira.example.com/mcp',
  mode: 'oauth',
} as const;

const ROWS = {
  needs_auth: { ...JIRA, status: 'needs_auth' },
  connected: { ...JIRA, status: 'connected', expiresAt: null, tasks: [] },
} satisfies Record<string, McpConnection>;

const createStore = () =>
  createMcpConnectionsStore({
    live: { onReady: () => () => {}, onNotice: () => () => {} },
    logger: { error: () => {} },
  });

// Risk: the store shows a list read before the last change, or drops the only list a read brought.
describe('McpConnectionsStore.read keeps the rows of the newest successful read', () => {
  it.each([
    {
      name: 'a read fails after an earlier one succeeded',
      first: 'connected' as const,
      second: 'error' as const,
      expected: 'connected',
    },
    {
      name: 'a read asked while another is in flight runs after it',
      first: 'connected' as const,
      second: 'needs_auth' as const,
      expected: 'needs_auth',
    },
  ])('$name', async ({ first, second, expected }) => {
    const answers: ((response: Response) => void)[] = [];

    server.use(
      http.get(
        `${API}/api/mcp/connections`,
        () => new Promise<Response>((resolve) => answers.push(resolve)),
      ),
    );

    const store = createStore();

    const older = store.read();
    const newer = store.read();
    await expect.poll(() => answers.length).toBe(1);
    answers[0]!(HttpResponse.json([ROWS[first]]));
    await older;
    await expect.poll(() => answers.length).toBe(2);

    answers[1]!(
      second === 'error'
        ? HttpResponse.json({ code: 'internal' }, { status: 500 })
        : HttpResponse.json([ROWS[second]]),
    );

    await newer.catch(() => undefined);

    expect(store.getState().rows.map((r) => r.status)).toEqual([expected]);
  });
});

// Catches: the outcome of one server ends the wait of another; a failure nobody has seen disappears when the list is
// read, or stays after the server was connected from a card.
describe('McpConnectionsStore keeps the sign-ins from "My access" by server', () => {
  type Store = ReturnType<typeof createStore>;

  it.each([
    {
      name: 'one of two sign-ins ended',
      act: (store: Store) => {
        store.signInStarted('sentry');
        store.signInEnded('jira', 'failed');
      },
      outcomes: [{ kind: 'failed', server: 'jira' }],
      left: { sentry: 'pending' },
    },
    {
      name: 'the list was read after a failure',
      act: (store: Store) => {
        store.signInEnded('jira', 'failed');
        return store.read();
      },
      outcomes: [{ kind: 'failed', server: 'jira' }],
      left: {},
    },
    {
      name: 'the server was connected from a card after a failure',
      act: (store: Store) => {
        store.signInEnded('jira', 'failed');
        store.connectedByCard('jira');
      },
      outcomes: [],
      left: {},
    },
    {
      name: 'the session ended during the sign-in',
      act: (store: Store) => store.signInEnded('jira', 'cancelled'),
      outcomes: [],
      left: {},
    },
  ])('$name', async ({ act, outcomes, left }) => {
    server.use(
      http.get(`${API}/api/mcp/connections`, () =>
        HttpResponse.json([ROWS.needs_auth]),
      ),
    );

    const store = createStore();
    store.signInStarted('jira');

    await act(store);

    expect(store.takeSignInOutcomes()).toEqual(outcomes);
    expect(store.getState().signIns).toEqual(left);
  });
});
