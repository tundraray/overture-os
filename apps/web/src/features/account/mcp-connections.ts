import type { McpConnection } from '@overture-os/contracts';
import { createStore, type StoreApi } from 'zustand/vanilla';
import { mcpApi } from './mcp-api';

type McpConnectionsState = {
  /**
   * The list the last read answered: the feed names a server's mode and address from it without a read of its own
   * (personal-token C3 web); empty until the first read.
   */
  rows: readonly McpConnection[];
  /** Grows with each change of the user's connections made in this tab: its readers read again. */
  version: number;
};

/** The user's MCP connections in the shell: one list, its readers subscribe and read again after a change. */
export type McpConnectionsStore = StoreApi<McpConnectionsState> & {
  /** Reads the list and keeps it as `rows`, unless the rows already come from a read that started later. */
  read: () => Promise<McpConnection[]>;
  /** 204, also when the user has no account on the server; the row turns `needs_auth` and the list is changed. */
  disconnect: (server: string) => Promise<void>;
  /** Saves or replaces the user's own token (personal-token KD-1); the row turns `connected` and the list is changed. */
  saveToken: (server: string, token: string) => Promise<void>;
  /** A connection was saved or removed in this tab outside the two calls above (the chat's connect card). */
  changed: () => void;
};

export function createMcpConnectionsStore(): McpConnectionsStore {
  const store = createStore<McpConnectionsState>()(() => ({
    rows: [],
    version: 0,
  }));
  const changed = (): void =>
    store.setState((state) => ({ version: state.version + 1 }));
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
  // An answer from a read older than the one the rows come from does not replace them; a failed newer read keeps them.
  let started = 0;
  let applied = 0;

  return Object.assign(store, {
    read: async (): Promise<McpConnection[]> => {
      started += 1;
      const mine = started;
      const rows = await mcpApi.connections();
      if (mine > applied) {
        applied = mine;
        store.setState({ rows });
      }
      return rows;
    },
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
