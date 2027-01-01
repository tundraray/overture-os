import { and, eq, isNull, lt, sql } from 'drizzle-orm';

import type { SettingsKey } from '@overture-os/contracts';

import type { Db } from '../db';
import { identitySessions, identityUsers, settings } from '../schema';

import {
  IS_ADMIN,
  MANAGE_PLUGINS,
  TRAIN_ANY,
  TRAIN_OWN,
} from './identity-columns';

/** Who opened a session: the web, or an installation of the desktop app. */
export type SessionOrigin =
  | { readonly source: 'web'; readonly installationId: null }
  | { readonly source: 'desktop'; readonly installationId: string };

/** The settings key the session check reads its limits from. */
const SIGN_IN_SETTINGS: SettingsKey = 'sign_in_settings';

/**
 * Drizzle queries of `identity_sessions`. Tokens and expiry rules live in the api's `SessionStore`.
 */
export class IdentitySessionsRepository {
  constructor(private readonly db: Db) {}

  /** Deletes the user's sessions created more than `absoluteMinutes` ago. */
  async deleteOlderThan(
    userId: string,
    absoluteMinutes: number,
  ): Promise<void> {
    await this.db.client
      .delete(identitySessions)
      .where(
        and(
          eq(identitySessions.userId, userId),
          lt(
            identitySessions.createdAt,
            sql`now() - make_interval(mins => ${absoluteMinutes})`,
          ),
        ),
      );
  }

  /** Inserts a session of the user under the hash of its token; returns the session id. */
  async insert(
    userId: string,
    tokenHash: string,
    { source, installationId }: SessionOrigin,
  ): Promise<string> {
    const [row] = await this.db.client
      .insert(identitySessions)
      .values({ tokenHash, userId, source, installationId })
      .returning({ id: identitySessions.id });

    if (row === undefined) {
      throw new Error('identity_sessions insert returned no row');
    }

    return row.id;
  }

  /**
   * Ends every live session of the user with the reason given: the rows stay, so a request
   * with such a cookie can still be told from one without a session.
   */
  async endLive(userId: string, endedReason: string): Promise<void> {
    await this.db.client
      .update(identitySessions)
      .set({ endedReason })
      .where(
        and(
          eq(identitySessions.userId, userId),
          isNull(identitySessions.endedReason),
        ),
      );
  }

  /** Deletes every session of the user (a password reset, a repair by the operator command). */
  async deleteOfUser(userId: string): Promise<void> {
    await this.db.client
      .delete(identitySessions)
      .where(eq(identitySessions.userId, userId));
  }

  /**
   * The session of the token hash with its user, admin, training and plugin rights and the value of the `sign_in_settings` key as
   * stored (the caller parses it), in one query.
   */
  async findByTokenHash(tokenHash: string) {
    const [row] = await this.db.client
      .select({
        sessionId: identitySessions.id,
        source: identitySessions.source,
        installationId: identitySessions.installationId,
        createdAt: identitySessions.createdAt,
        lastSeenAt: identitySessions.lastSeenAt,
        endedReason: identitySessions.endedReason,
        userId: identityUsers.id,
        email: identityUsers.email,
        name: identityUsers.name,
        status: identityUsers.status,
        isAdmin: IS_ADMIN,
        trainOwn: TRAIN_OWN,
        trainAny: TRAIN_ANY,
        managePlugins: MANAGE_PLUGINS,
        hasPassword: sql<boolean>`${identityUsers.passwordHash} is not null`,
        language: identityUsers.language,
        theme: identityUsers.theme,
        timeZone: identityUsers.timeZone,
        notificationLevel: identityUsers.notificationLevel,
        userCreatedAt: identityUsers.createdAt,
        newsSeenId: identityUsers.newsSeenId,
        tourDoneAt: identityUsers.tourDoneAt,
        assistantThreadId: identityUsers.assistantThreadId,
        assistantName: identityUsers.assistantName,
        signInSettings: settings.value,
      })
      .from(identitySessions)
      .innerJoin(identityUsers, eq(identityUsers.id, identitySessions.userId))
      .innerJoin(settings, eq(settings.key, SIGN_IN_SETTINGS))
      .where(eq(identitySessions.tokenHash, tokenHash));

    return row;
  }

  /** Writes the time of the session's last request. */
  async touch(sessionId: string, now: Date): Promise<void> {
    await this.db.client
      .update(identitySessions)
      .set({ lastSeenAt: now })
      .where(eq(identitySessions.id, sessionId));
  }

  /** Deletes the session. */
  async delete(sessionId: string): Promise<void> {
    await this.db.client
      .delete(identitySessions)
      .where(eq(identitySessions.id, sessionId));
  }
}
