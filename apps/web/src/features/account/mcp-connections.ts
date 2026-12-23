import type { McpConnection } from '@overture-os/contracts';
import { createStore, type StoreApi } from 'zustand/vanilla';
import { describeApiError } from '@/lib/api/api-request';
import { createCoalescedRunner } from '@/lib/live/coalesced-runner';
import type { LiveStore } from '@/lib/live/live-store';
import type { logger as appLogger } from '@/lib/logger';
import { mcpApi } from './mcp-api';

type McpConnectionsState = {
  /**
   * The list the last read answered: the feed names a server's mode and address from it without a read of its own
   * (personal-token C3 web); empty until the first read.
   */
  rows: readonly McpConnection[];
};

/**
 * The user's MCP connections in the shell: one list for every reader. The store itself reads it again each time the live
 * stream opens, on a notice about a connection and after a change made in this tab.
 */
export type McpConnectionsStore = StoreApi<McpConnectionsState> & {
  /**
   * Reads the list into `rows`. Asked while a read is in flight, it gets one more read after that one, shared by every
   * request made meanwhile. Rejects when that read fails; the rows stay.
   */
  read: () => Promise<void>;
  /** 204, also when the user has no account on the server; the row turns `needs_auth` and the list is changed. */
  disconnect: (server: string) => Promise<void>;
  /** Saves or replaces the user's own token (personal-token KD-1); the row turns `connected` and the list is changed. */
  saveToken: (server: string, token: string) => Promise<void>;
  /** A connection was saved or removed in this tab outside the two calls above (the chat's connect card). */
  changed: () => void;
};

export function createMcpConnectionsStore({
  live,
  logger,
}: {
  live: Pick<LiveStore, 'onReady' | 'onNotice'>;
  logger: Pick<typeof appLogger, 'error'>;
}): McpConnectionsStore {
  const store = createStore<McpConnectionsState>()(() => ({ rows: [] }));
  const reads = createCoalescedRunner(
    async () => store.setState({ rows: await mcpApi.connections() }),
    { minIntervalMs: 0 },
  );
  const changed = (): void => {
    reads.request().catch((error: unknown) => {
      logger.error('mcp connections: read failed', describeApiError(error));
    });
  };
  live.onReady(changed);
  live.onNotice((notice) => {
    if (notice.kind === 'mcp_connection') changed();
  });
  /** The DELETE and the PUT answer 204 with no body: the row becomes a whole new value, without the earlier status's fields. */
  const replaceRow = (
    server: string,
    state:
      | { status: 'needs_auth' }
      | { status: 'connected'; expiresAt: null; schedules: [] },
  ): void =>
    store.setState(({ rows }) => ({
      rows: rows.map((row) =>
        row.server === server
          ? { server: row.server, url: row.url, mode: row.mode, ...state }
          : row,
      ),
    }));

  return Object.assign(store, {
    read: (): Promise<void> => reads.request(),
    disconnect: async (server: string): Promise<void> => {
      await mcpApi.disconnect(server);
      replaceRow(server, { status: 'needs_auth' });
      changed();
    },
    saveToken: async (server: string, token: string): Promise<void> => {
      await mcpApi.saveToken(server, token);
      replaceRow(server, {
        status: 'connected',
        expiresAt: null,
        schedules: [],
      });
      changed();
    },
    changed,
  });
}
