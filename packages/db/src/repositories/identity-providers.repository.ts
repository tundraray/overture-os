import { and, asc, eq, gt, lte, sql } from 'drizzle-orm';

import type { Db } from '../db';
import { identityLoginRequests, identityProviders } from '../schema';

/** A row of `identity_providers`; `type` and `options` are read by the api, which owns their shape. */
export type IdentityProviderRow = typeof identityProviders.$inferSelect;

/** What creation writes; a new provider is always disabled. */
export type NewIdentityProviderRow = Pick<
  typeof identityProviders.$inferInsert,
  'type' | 'name' | 'options'
>;

/** What may change after creation. */
export type IdentityProviderPatch = Pick<
  typeof identityProviders.$inferInsert,
  'name' | 'enabled' | 'options'
>;

type LoginRequestRow = typeof identityLoginRequests.$inferSelect;
type ProviderLogin = Record<
  'state' | 'providerId' | 'nonce' | 'codeVerifier' | 'next',
  string
>;
type DesktopLogin = Record<
  'codeHash' | 'userId' | 'redirectUri' | 'challenge',
  string
>;

/** The database check requires every field of exactly one kind of request. */
export type NewIdentityLoginRequestRow = ProviderLogin | DesktopLogin;

/** The creation order of the providers (`created_at`, then `id`). */
const CREATION_ORDER = [
  asc(identityProviders.createdAt),
  asc(identityProviders.id),
];

/**
 * Drizzle queries of `identity_providers` and `identity_login_requests`.
 */
export class IdentityProvidersRepository {
  constructor(private readonly db: Db) {}

  /** The providers in creation order. */
  list() {
    return this.db.client
      .select({
        id: identityProviders.id,
        type: identityProviders.type,
        name: identityProviders.name,
        enabled: identityProviders.enabled,
      })
      .from(identityProviders)
      .orderBy(...CREATION_ORDER);
  }

  /** The enabled providers in creation order, as the sign-in page shows them. */
  listEnabled() {
    return this.db.client
      .select({
        id: identityProviders.id,
        name: identityProviders.name,
        type: identityProviders.type,
      })
      .from(identityProviders)
      .where(eq(identityProviders.enabled, true))
      .orderBy(...CREATION_ORDER);
  }

  async find(id: string): Promise<IdentityProviderRow | undefined> {
    const [row] = await this.db.client
      .select()
      .from(identityProviders)
      .where(eq(identityProviders.id, id));

    return row;
  }

  /** A new provider, always disabled. */
  async insert(values: NewIdentityProviderRow): Promise<IdentityProviderRow> {
    const [row] = await this.db.client
      .insert(identityProviders)
      .values({ ...values, enabled: false })
      .returning();

    if (row === undefined) {
      throw new Error('identity_providers insert returned no row');
    }

    return row;
  }

  /** Writes the change and raises `version`. */
  async update(id: string, values: IdentityProviderPatch): Promise<void> {
    await this.db.client
      .update(identityProviders)
      .set({ ...values, version: sql`${identityProviders.version} + 1` })
      .where(eq(identityProviders.id, id));
  }

  async insertLoginRequest(
    values: NewIdentityLoginRequestRow & Pick<LoginRequestRow, 'expiresAt'>,
  ): Promise<string> {
    const [row] = await this.db.client
      .insert(identityLoginRequests)
      .values(values)
      .returning({ id: identityLoginRequests.id });

    if (row === undefined) {
      throw new Error('identity_login_requests insert returned no row');
    }

    return row.id;
  }

  /** Deletes the request of this `state` and returns it: a second return finds nothing. */
  async consumeProviderLogin(state: string) {
    const [row] = await this.db.client
      .delete(identityLoginRequests)
      .where(eq(identityLoginRequests.state, state))
      .returning({
        id: identityLoginRequests.id,
        expiresAt: identityLoginRequests.expiresAt,
        state: sql<string>`${identityLoginRequests.state}`,
        providerId: sql<string>`${identityLoginRequests.providerId}`,
        nonce: sql<string>`${identityLoginRequests.nonce}`,
        codeVerifier: sql<string>`${identityLoginRequests.codeVerifier}`,
        next: sql<string>`${identityLoginRequests.next}`,
      });

    return row;
  }

  /** Only a live code bound to this callback and verifier is consumed. */
  async consumeDesktopLogin(proof: Omit<DesktopLogin, 'userId'>) {
    const [row] = await this.db.client
      .delete(identityLoginRequests)
      .where(
        and(
          eq(identityLoginRequests.codeHash, proof.codeHash),
          eq(identityLoginRequests.redirectUri, proof.redirectUri),
          eq(identityLoginRequests.challenge, proof.challenge),
          gt(identityLoginRequests.expiresAt, sql`now()`),
        ),
      )
      .returning({
        id: identityLoginRequests.id,
        userId: sql<string>`${identityLoginRequests.userId}`,
      });

    return row;
  }

  /** Deletes every sign-in request past its expiry; returns how many went. */
  async deleteExpiredLoginRequests(): Promise<number> {
    const deleted = await this.db.client
      .delete(identityLoginRequests)
      .where(lte(identityLoginRequests.expiresAt, sql`now()`))
      .returning({ id: identityLoginRequests.id });

    return deleted.length;
  }
}
