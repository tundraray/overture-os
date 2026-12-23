import { and, asc, eq } from 'drizzle-orm';
import type { Db } from '../db';
import { type ExpiryWarning, mcpAccounts } from '../schema';

/** A row of `mcp_accounts`: a user's connection to a server, live or ended. */
export type McpAccountRow = typeof mcpAccounts.$inferSelect;

/** Tokens as the authorization server issued them, stored as is, with the warning planned for their end. */
export interface McpTokens {
  readonly accessToken: string;
  readonly refreshToken: string | null;
  readonly expiresAt: Date | null;
  readonly expiryWarning: ExpiryWarning | null;
}

/** An account as its reader saw it: a change applies only while the row still holds this access token. */
export interface HeldMcpAccount {
  readonly ownerId: string;
  readonly server: string;
  readonly accessToken: string;
}

export type McpAccountChange = Partial<
  Pick<
    McpAccountRow,
    'accessToken' | 'refreshToken' | 'expiresAt' | 'expiryWarning'
  >
>;

/** An account a connection writes. */
export interface NewMcpAccount extends McpTokens {
  readonly ownerId: string;
  readonly server: string;
}

function accountKey(server: string, ownerId: string) {
  return and(eq(mcpAccounts.server, server), eq(mcpAccounts.ownerId, ownerId));
}

/**
 * Drizzle queries of `mcp_accounts` (ADR-0014): tokens are read by
 * the pair "server — owner" only. No method opens a transaction or calls out of the process.
 */
export class McpAccountsRepository {
  constructor(private readonly db: Db) {}

  async find(
    server: string,
    ownerId: string,
  ): Promise<McpAccountRow | undefined> {
    const [row] = await this.db.client
      .select()
      .from(mcpAccounts)
      .where(accountKey(server, ownerId));
    return row;
  }

  /** The user's accounts by server: the second of the two queries of a tool set. */
  listOwned(ownerId: string): Promise<McpAccountRow[]> {
    return this.db.client
      .select()
      .from(mcpAccounts)
      .where(eq(mcpAccounts.ownerId, ownerId))
      .orderBy(asc(mcpAccounts.server));
  }

  /** Saves a fresh connection; a reconnection replaces the tokens. */
  async upsert(account: NewMcpAccount): Promise<void> {
    const connected = {
      accessToken: account.accessToken,
      refreshToken: account.refreshToken,
      expiresAt: account.expiresAt,
      expiryWarning: account.expiryWarning,
    };
    await this.db.client
      .insert(mcpAccounts)
      .values({
        ownerId: account.ownerId,
        server: account.server,
        ...connected,
      })
      .onConflictDoUpdate({
        target: [mcpAccounts.ownerId, mcpAccounts.server],
        set: connected,
      });
  }

  /** Changes the account while it holds the same access token; `false` when it was replaced, ended or removed meanwhile. */
  async update(
    held: HeldMcpAccount,
    change: McpAccountChange,
  ): Promise<boolean> {
    const rows = await this.db.client
      .update(mcpAccounts)
      .set(change)
      .where(
        and(
          accountKey(held.server, held.ownerId),
          eq(mcpAccounts.accessToken, held.accessToken),
        ),
      )
      .returning({ server: mcpAccounts.server });
    return rows.length > 0;
  }

  /** Removes the account and returns its row; `undefined` when there was none. */
  async delete(
    server: string,
    ownerId: string,
  ): Promise<McpAccountRow | undefined> {
    const [row] = await this.db.client
      .delete(mcpAccounts)
      .where(accountKey(server, ownerId))
      .returning();
    return row;
  }
}
