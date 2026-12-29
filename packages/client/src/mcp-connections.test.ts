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
  connected: { ...JIRA, status: 'connected', expiresAt: null, schedules: [] },
} satisfies Record<string, McpConnection>;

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
    const answers: Array<(response: Response) => void> = [];
    server.use(
      http.get(
        `${API}/api/mcp/connections`,
        () => new Promise<Response>((resolve) => answers.push(resolve)),
      ),
    );
    const store = createMcpConnectionsStore({
      live: { onReady: () => () => {}, onNotice: () => () => {} },
      logger: { error: () => {} },
    });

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
