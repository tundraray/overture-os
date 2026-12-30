import { createStore, type StoreApi } from 'zustand/vanilla';

import type { McpConnection } from '@overture-os/contracts';

import { describeApiError } from './api-request';
import { createCoalescedRunner } from './coalesced-runner';
import type { LiveStore } from './live-store';
import { mcpApi } from './mcp-api';
import type { McpConnectReturn } from './mcp-connect';

/** `failed` and `connected` wait for the section "Connections" to show them. */
export type McpSignInState = 'pending' | 'failed' | 'connected';

type McpConnectionsState = {
  /**
   * The list the last read answered: the feed names a server's mode and address from it without a read of its own
   * (personal-token C3 web); empty until the first read.
   */
  rows: readonly McpConnection[];
  /** Sign-ins from "My access" by server, where the app stays open during them; reading the list changes none. */
  signIns: Readonly<Record<string, McpSignInState>>;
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
  signInStarted: (server: string) => void;
  signInEnded: (
    server: string,
    outcome: 'connected' | 'failed' | 'cancelled',
  ) => void;
  /** A sign-in from a card drops the earlier failure of the same server that nobody has seen. */
  connectedByCard: (server: string) => void;
  /** Hands over the outcomes to show and forgets them. */
  takeSignInOutcomes: () => McpConnectReturn[];
};

export function createMcpConnectionsStore({
  live,
  logger,
}: {
  live: Pick<LiveStore, 'onReady' | 'onNotice'>;
  logger: {
    error(message: string, fields: Record<string, unknown>): void;
  };
}): McpConnectionsStore {
  const store = createStore<McpConnectionsState>()(() => ({
    rows: [],
    signIns: {},
  }));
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

  const setSignIn = (server: string, state: McpSignInState | null): void =>
    store.setState(({ signIns }) => {
      const { [server]: _previous, ...others } = signIns;
      return {
        signIns: state === null ? others : { ...others, [server]: state },
      };
    });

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
    signInStarted: (server: string): void => setSignIn(server, 'pending'),
    signInEnded: (
      server: string,
      outcome: 'connected' | 'failed' | 'cancelled',
    ): void => {
      setSignIn(server, outcome === 'cancelled' ? null : outcome);
      if (outcome === 'connected') changed();
    },
    connectedByCard: (server: string): void => {
      if (store.getState().signIns[server] === 'failed')
        setSignIn(server, null);
    },
    takeSignInOutcomes: (): McpConnectReturn[] => {
      const outcomes: McpConnectReturn[] = [];
      for (const [server, kind] of Object.entries(store.getState().signIns)) {
        if (kind === 'pending') continue;
        outcomes.push({ kind, server });
        setSignIn(server, null);
      }
      return outcomes;
    },
  });
}
