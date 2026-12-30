import {
  UserStatusSchema,
  type Language,
  type NotificationLevel,
  type ThemeId,
  type UserStatus,
} from '@overture-os/contracts';
import { and, asc, eq, ilike, inArray, or, sql } from 'drizzle-orm';
import type { Db } from '../db';
import { identityUsers } from '../schema';
import { containsPattern } from './contains-pattern';
import {
  IS_ADMIN,
  MANAGE_PLUGINS,
  TRAIN_ANY,
  TRAIN_OWN,
} from './identity-columns';

/** A row of `identity_users`. */
export type IdentityUserRow = typeof identityUsers.$inferSelect;

export interface NewLocalUserRow {
  /** Normalized by the caller. */
  login: string;
  /** Normalized by the caller. */
  email: string;
  name: string;
  passwordHash: string;
}

/** Position of the last user of a list page: the order is name, then id. */
export interface UserListPosition {
  name: string;
  id: string;
}

export interface UserPageQuery {
  /** Matched against name, email and login ignoring case; absent or blank lists everyone. */
  search?: string;
  /** The users strictly after this position; absent for the first page. */
  after?: UserListPosition;
  /** Only users with this status; absent lists every status. */
  status?: UserStatus;
  limit: number;
}

/**
 * Drizzle queries of `identity_users`. The id is always the database's `gen_random_uuid()`
 * (ADR-0012, Invariant 3).
 */
export class IdentityUsersRepository {
  constructor(private readonly db: Db) {}

  async findByLogin(login: string): Promise<IdentityUserRow | undefined> {
    const [row] = await this.db.client
      .select()
      .from(identityUsers)
      .where(eq(identityUsers.login, login));
    return row;
  }

  async insertLocal(user: NewLocalUserRow): Promise<IdentityUserRow> {
    const [row] = await this.db.client
      .insert(identityUsers)
      .values(user)
      .returning();
    if (row === undefined)
      throw new Error('identity_users insert returned no row');
    return row;
  }

  /**
   * The user of a provider sign-in (AC-04.1, AC-04.2): the one with this normalized email, or a new
   * one without roles (JIT). The name from the ID token replaces the stored one when the token has it;
   * the status, roles, login and password stay as they are.
   */
  async upsertFromProvider(user: {
    email: string;
    name: string | undefined;
  }): Promise<IdentityUserRow> {
    const [row] = await this.db.client
      .insert(identityUsers)
      .values({ email: user.email, name: user.name ?? '' })
      .onConflictDoUpdate({
        target: identityUsers.email,
        set:
          user.name === undefined ? { email: user.email } : { name: user.name },
      })
      .returning();
    if (row === undefined)
      throw new Error('identity_users upsert returned no row');
    return row;
  }

  async findById(userId: string): Promise<IdentityUserRow | undefined> {
    const [row] = await this.db.client
      .select()
      .from(identityUsers)
      .where(eq(identityUsers.id, userId));
    return row;
  }

  /** The user whose assistant conversation has this id; `undefined` — the id is issued to nobody. */
  async assistantOwner(threadId: string): Promise<string | undefined> {
    const [row] = await this.db.client
      .select({ id: identityUsers.id })
      .from(identityUsers)
      .where(eq(identityUsers.assistantThreadId, threadId));
    return row?.id;
  }

  /** The user's personal instruction (agent-guidance KD-4); `undefined` for an unknown user. */
  async instructions(userId: string): Promise<string | undefined> {
    const [row] = await this.db.client
      .select({ instructions: identityUsers.instructions })
      .from(identityUsers)
      .where(eq(identityUsers.id, userId));
    return row?.instructions;
  }

  /** The name the user gave the assistant, `null` — the default one, and the language of it; `undefined` for an unknown user. */
  async assistantNaming(
    userId: string,
  ): Promise<Pick<IdentityUserRow, 'assistantName' | 'language'> | undefined> {
    const [row] = await this.db.client
      .select({
        assistantName: identityUsers.assistantName,
        language: identityUsers.language,
      })
      .from(identityUsers)
      .where(eq(identityUsers.id, userId));
    return row;
  }

  /** What the turn context block of the user's steps shows (turn-context KD-1); `undefined` for an unknown one. */
  async turnProfile(
    userId: string,
  ): Promise<{ name: string; timeZone: string | null } | undefined> {
    const [row] = await this.db.client
      .select({ name: identityUsers.name, timeZone: identityUsers.timeZone })
      .from(identityUsers)
      .where(eq(identityUsers.id, userId));
    return row;
  }

  /**
   * The user's admin, training and plugin rights now, by the rule of the session; `undefined` for an unknown one
   * (trainer-continue design-server.md, KD-1: a revival checks its starter's current roles).
   */
  async rights(userId: string): Promise<
    | {
        isAdmin: boolean;
        trainOwn: boolean;
        trainAny: boolean;
        managePlugins: boolean;
      }
    | undefined
  > {
    const [row] = await this.db.client
      .select({
        isAdmin: IS_ADMIN,
        trainOwn: TRAIN_OWN,
        trainAny: TRAIN_ANY,
        managePlugins: MANAGE_PLUGINS,
      })
      .from(identityUsers)
      .where(eq(identityUsers.id, userId));
    return row;
  }

  /** Id, name, email and status of the users named, by name; one without a name stands by the email. */
  async names(
    userIds: string[],
  ): Promise<Pick<IdentityUserRow, 'id' | 'name' | 'email' | 'status'>[]> {
    if (userIds.length === 0) return [];
    return this.db.client
      .select({
        id: identityUsers.id,
        name: identityUsers.name,
        email: identityUsers.email,
        status: identityUsers.status,
      })
      .from(identityUsers)
      .where(inArray(identityUsers.id, userIds))
      .orderBy(
        sql`coalesce(nullif(${identityUsers.name}, ''), ${identityUsers.email})`,
      );
  }

  /** Up to `limit` users by name, then id, strictly after `after` (keyset over the pair). */
  async page(query: UserPageQuery): Promise<IdentityUserRow[]> {
    const search = query.search?.trim();
    const pattern = search ? containsPattern(search) : undefined;
    return this.db.client
      .select()
      .from(identityUsers)
      .where(
        and(
          pattern === undefined
            ? undefined
            : or(
                ilike(identityUsers.name, pattern),
                ilike(identityUsers.email, pattern),
                ilike(identityUsers.login, pattern),
              ),
          query.after === undefined
            ? undefined
            : sql`(${identityUsers.name}, ${identityUsers.id}) > (${query.after.name}, ${query.after.id}::uuid)`,
          query.status === undefined
            ? undefined
            : eq(identityUsers.status, query.status),
        ),
      )
      .orderBy(asc(identityUsers.name), asc(identityUsers.id))
      .limit(query.limit);
  }

  /** Replaces the password hash; the status stays as it is. */
  async setPasswordHash(userId: string, passwordHash: string): Promise<void> {
    await this.db.client
      .update(identityUsers)
      .set({ passwordHash })
      .where(eq(identityUsers.id, userId));
  }

  /** Gives or takes the personal admin right. */
  async setPersonalAdmin(userId: string, enabled: boolean): Promise<void> {
    await this.db.client
      .update(identityUsers)
      .set({ isAdmin: enabled })
      .where(eq(identityUsers.id, userId));
  }

  /** Turns the account on or off; nothing else of the user changes. */
  async setStatus(userId: string, status: UserStatus): Promise<void> {
    await this.db.client
      .update(identityUsers)
      .set({ status })
      .where(eq(identityUsers.id, userId));
  }

  /** Sets a new password hash and turns the account on. */
  async setPasswordAndEnable(
    userId: string,
    passwordHash: string,
  ): Promise<void> {
    await this.db.client
      .update(identityUsers)
      .set({ passwordHash, status: UserStatusSchema.enum.active })
      .where(eq(identityUsers.id, userId));
  }

  /** Records the user's interface language. */
  async setLanguage(userId: string, language: Language): Promise<void> {
    await this.db.client
      .update(identityUsers)
      .set({ language })
      .where(eq(identityUsers.id, userId));
  }

  /** Records the user's own theme; null — as in the organisation. */
  async setTheme(userId: string, theme: ThemeId | null): Promise<void> {
    await this.db.client
      .update(identityUsers)
      .set({ theme })
      .where(eq(identityUsers.id, userId));
  }

  /** Records the user's browser time zone, an IANA name the caller checked. */
  async setTimeZone(userId: string, timeZone: string): Promise<void> {
    await this.db.client
      .update(identityUsers)
      .set({ timeZone })
      .where(eq(identityUsers.id, userId));
  }

  /** Replaces the user's personal instruction (agent-guidance KD-8). */
  async setInstructions(userId: string, instructions: string): Promise<void> {
    await this.db.client
      .update(identityUsers)
      .set({ instructions })
      .where(eq(identityUsers.id, userId));
  }

  /** Records the name the user gave the assistant; null — the default one. */
  async setAssistantName(
    userId: string,
    assistantName: string | null,
  ): Promise<void> {
    await this.db.client
      .update(identityUsers)
      .set({ assistantName })
      .where(eq(identityUsers.id, userId));
  }

  /** Records the user's default notification level. */
  async setNotificationLevel(
    userId: string,
    notificationLevel: NotificationLevel,
  ): Promise<void> {
    await this.db.client
      .update(identityUsers)
      .set({ notificationLevel })
      .where(eq(identityUsers.id, userId));
  }

  /** Records the id of the newest "What's new" entry the user has seen. */
  async setNewsSeen(userId: string, newsSeenId: string): Promise<void> {
    await this.db.client
      .update(identityUsers)
      .set({ newsSeenId })
      .where(eq(identityUsers.id, userId));
  }

  /** Marks the first-run tour finished or skipped now. */
  async setTourDone(userId: string): Promise<void> {
    await this.db.client
      .update(identityUsers)
      .set({ tourDoneAt: sql`now()` })
      .where(eq(identityUsers.id, userId));
  }

  async markSignedIn(userId: string): Promise<void> {
    await this.db.client
      .update(identityUsers)
      .set({ lastSignInAt: sql`now()` })
      .where(eq(identityUsers.id, userId));
  }
}
