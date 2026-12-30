import { type HttpException, Inject, Injectable } from '@nestjs/common';
import { LOGGER, type Logger } from '@overture-os/common';
import {
  ADMIN_USER_PAGE_SIZE,
  IdentityValidationReason,
  UserStatusSchema,
  type AdminUserDetail,
  type AdminUserListQuery,
  type AdminUserPage,
  type AdminUserSummary,
  type CreateLocalUserBody,
  type Language,
  type NotificationLevel,
  type PasswordChangeBody,
  type ShareUserPage,
  type ThemeId,
  type UserStatus,
} from '@overture-os/contracts';
import {
  IdentityRolesRepository,
  IdentitySessionsRepository,
  type IdentityUserRow,
  IdentityUsersRepository,
  type MemberRoleRow,
  PushSubscriptionsRepository,
  type UserListPosition,
  Db,
} from '@overture-os/db';
import { z } from 'zod';
import { AuditLog, PASSWORD_SET } from '../../audit/audit-log';
import { isUuid } from '../../common/is-uuid';
import { decodeCursor, encodeCursor } from '../../common/opaque-cursor';
import { normalizeIdentifier, takenField } from '../identity-fields';
import {
  checkNewPassword,
  hashPassword,
  verifyPassword,
} from '../sign-in/password';
import { ENDED_BY_BLOCK } from '../session/session.store';
import { httpError } from '../../common/api-error';

/** The `{ id, name }` of each role, as the admin views and the audit carry it. */
export function roleRefs(
  roles: MemberRoleRow[],
): { id: string; name: string }[] {
  return roles.map(({ id, name }) => ({ id, name }));
}

/** The admin view of a user; roles are passed by the caller. */
function toAdminUserSummary(
  user: IdentityUserRow,
  roles: MemberRoleRow[],
): AdminUserSummary {
  return {
    id: user.id,
    email: user.email,
    name: user.name,
    login: user.login,
    status: UserStatusSchema.parse(user.status),
    lastSignInAt: user.lastSignInAt?.toISOString() ?? null,
    roles: roleRefs(roles),
  };
}

/** Opaque list cursor: base64url of `{ n: name, i: id }` of the last user of the page. */
const UserCursorSchema = z.strictObject({ n: z.string(), i: z.uuid() });

function encodeUserCursor(user: UserListPosition): string {
  return encodeCursor({ n: user.name, i: user.id });
}

/** A cursor of `encodeUserCursor`; anything else is 400 VALIDATION_FAILED with `invalid_cursor`. */
function decodeUserCursor(cursor: string): UserListPosition {
  const { n, i } = decodeCursor(cursor, UserCursorSchema, () =>
    httpError('VALIDATION_FAILED', IdentityValidationReason.INVALID_CURSOR),
  );
  return { name: n, id: i };
}

/** Users managed by an administrator (FR-33) and the user's own password (AC-33.3). */
@Injectable()
export class UsersService {
  constructor(
    private readonly db: Db,
    private readonly users: IdentityUsersRepository,
    private readonly roles: IdentityRolesRepository,
    private readonly sessions: IdentitySessionsRepository,
    private readonly pushSubscriptions: PushSubscriptionsRepository,
    private readonly auditLog: AuditLog,
    @Inject(LOGGER) private readonly logger: Logger,
  ) {}

  /** A page of users by name, then id; the search matches name, email and login ignoring case. */
  async list(query: AdminUserListQuery): Promise<AdminUserPage> {
    const { page, nextCursor } = await this.page(query);
    const roles = await this.roles.ofUsers(page.map((user) => user.id));
    return {
      users: page.map((user) =>
        toAdminUserSummary(
          user,
          roles.filter((role) => role.userId === user.id),
        ),
      ),
      nextCursor,
    };
  }

  /** The same page for a user's "Share": only active users, only what the picker shows. */
  async listForShare(query: AdminUserListQuery): Promise<ShareUserPage> {
    const { page, nextCursor } = await this.page(
      query,
      UserStatusSchema.enum.active,
    );
    return {
      users: page.map(({ id, name, email }) => ({ id, name, email })),
      nextCursor,
    };
  }

  private async page(
    query: AdminUserListQuery,
    status?: UserStatus,
  ): Promise<{ page: IdentityUserRow[]; nextCursor: string | null }> {
    const after =
      query.cursor === undefined ? undefined : decodeUserCursor(query.cursor);
    const rows = await this.users.page({
      search: query.query,
      after,
      status,
      limit: ADMIN_USER_PAGE_SIZE + 1,
    });
    const page = rows.slice(0, ADMIN_USER_PAGE_SIZE);
    const last = page.at(-1);
    return {
      page,
      nextCursor:
        rows.length > ADMIN_USER_PAGE_SIZE && last !== undefined
          ? encodeUserCursor(last)
          : null,
    };
  }

  /** The user with where his admin right comes from. 404 USER_NOT_FOUND. */
  async detail(userId: string): Promise<AdminUserDetail> {
    const user = await this.findOr404(userId);
    const roles = await this.roles.ofUsers([user.id]);
    return {
      ...toAdminUserSummary(user, roles),
      adminRight: {
        personal: user.isAdmin,
        roles: roleRefs(roles.filter((role) => role.isAdmin)),
      },
    };
  }

  /**
   * A local account without roles (AC-33.1). 400 `weak_password`, 409 LOGIN_TAKEN or EMAIL_TAKEN;
   * the audit `admin_change` carries `password_changed` instead of the password.
   */
  async createLocal(
    actorId: string,
    body: CreateLocalUserBody,
  ): Promise<AdminUserSummary> {
    const startedAt = Date.now();
    checkNewPassword(body.password);
    const passwordHash = await hashPassword(body.password);
    const user = await this.db
      .transaction(async () => {
        const created = await this.users.insertLocal({
          login: normalizeIdentifier(body.login),
          email: normalizeIdentifier(body.email),
          name: body.name,
          passwordHash,
        });
        await this.auditLog.record({
          kind: 'admin_change',
          actor: actorId,
          objectType: 'user',
          objectId: created.id,
          before: null,
          after: {
            login: created.login,
            email: created.email,
            name: created.name,
            status: created.status,
            password: PASSWORD_SET,
          },
          outcome: 'ok',
        });
        return created;
      })
      .catch((error: unknown) => {
        const taken = takenField(error);
        if (taken === 'login') throw httpError('LOGIN_TAKEN');
        if (taken === 'email') throw httpError('EMAIL_TAKEN');
        throw error;
      });
    this.logger.info('local account created', {
      actorId,
      userId: user.id,
      outcome: 'ok',
      durationMs: Date.now() - startedAt,
    });
    return toAdminUserSummary(user, []);
  }

  /**
   * The administrator sets a new password of a local account and ends all its sessions in the same
   * transaction (DC-16, Invariant 1). 404 USER_NOT_FOUND, 409 NOT_LOCAL_ACCOUNT, 400 `weak_password`.
   */
  async resetPassword(
    actorId: string,
    userId: string,
    password: string,
  ): Promise<void> {
    const startedAt = Date.now();
    const user = await this.findOr404(userId);
    if (user.passwordHash === null) throw httpError('NOT_LOCAL_ACCOUNT');
    checkNewPassword(password);
    const passwordHash = await hashPassword(password);
    await this.db.transaction(async () => {
      await this.users.setPasswordHash(user.id, passwordHash);
      await this.sessions.deleteOfUser(user.id);
      const target = {
        actor: actorId,
        objectType: 'user',
        objectId: user.id,
        outcome: 'ok',
      };
      await this.auditLog.record({ kind: 'password_reset', ...target });
      await this.auditLog.record({
        kind: 'admin_change',
        ...target,
        before: null,
        after: { password: PASSWORD_SET, sessionsEnded: true },
      });
    });
    this.logger.info('password reset by administrator', {
      actorId,
      userId: user.id,
      outcome: 'ok',
      durationMs: Date.now() - startedAt,
    });
  }

  /** Gives or takes the personal admin right; `admin_change` with before and after. 404 USER_NOT_FOUND. */
  async setPersonalAdmin(
    actorId: string,
    userId: string,
    enabled: boolean,
  ): Promise<AdminUserDetail> {
    const startedAt = Date.now();
    const user = await this.findOr404(userId);
    await this.db.transaction(async () => {
      await this.users.setPersonalAdmin(user.id, enabled);
      await this.auditLog.record({
        kind: 'admin_change',
        actor: actorId,
        objectType: 'user',
        objectId: user.id,
        before: { isAdmin: user.isAdmin },
        after: { isAdmin: enabled },
        outcome: 'ok',
      });
    });
    this.logger.info('personal admin right set', {
      actorId,
      userId: user.id,
      before: user.isAdmin,
      after: enabled,
      outcome: 'ok',
      durationMs: Date.now() - startedAt,
    });
    return this.detail(user.id);
  }

  /**
   * Blocks the user (KD-4, Flow 4, AC-07.2): in one transaction the status becomes `disabled`,
   * every live session ends with `account_disabled` and `admin_change` is written. Running agents are
   * not stopped here: each ends at its next model or tool call, which the access gate refuses with
   * `owner_disabled` (design-access.md KD-5). 404 USER_NOT_FOUND.
   */
  async disable(actorId: string, userId: string): Promise<AdminUserSummary> {
    return this.changeStatus(actorId, userId, UserStatusSchema.enum.disabled);
  }

  /**
   * Sign-out on a device deletes its push subscription by the endpoint, whoever owns it (attention-push KD-3): only
   * the browser knows its endpoint, and the answer is the same whatever happened.
   */
  async forgetPushDevice(endpoint: string): Promise<void> {
    await this.pushSubscriptions.deleteByEndpoint(endpoint);
    this.logger.info('push subscription deleted on sign-out', {
      outcome: 'ok',
    });
  }

  /** Unblocks the user (AC-07.4): only the status; old sessions stay ended. 404 USER_NOT_FOUND. */
  async enable(actorId: string, userId: string): Promise<AdminUserSummary> {
    return this.changeStatus(actorId, userId, UserStatusSchema.enum.active);
  }

  private async changeStatus(
    actorId: string,
    userId: string,
    status: UserStatus,
  ): Promise<AdminUserSummary> {
    const startedAt = Date.now();
    const user = await this.findOr404(userId);
    const disabling = status === UserStatusSchema.enum.disabled;
    await this.db.transaction(async () => {
      await this.users.setStatus(user.id, status);
      if (disabling) {
        await this.sessions.endLive(user.id, ENDED_BY_BLOCK);
        // attention-push KD-3: a disabled user has no device subscriptions; enabling does not bring them back.
        await this.pushSubscriptions.deleteByUser(user.id);
      }
      await this.auditLog.record({
        kind: 'admin_change',
        actor: actorId,
        objectType: 'user',
        objectId: user.id,
        before: { status: user.status },
        after: disabling ? { status, sessionsEnded: true } : { status },
        outcome: 'ok',
      });
    });
    this.logger.info(disabling ? 'user blocked' : 'user unblocked', {
      actorId,
      userId: user.id,
      before: user.status,
      after: status,
      outcome: 'ok',
      durationMs: Date.now() - startedAt,
    });
    const roles = await this.roles.ofUsers([user.id]);
    return toAdminUserSummary({ ...user, status }, roles);
  }

  /**
   * The user changes his own password (AC-33.3, AC-33.4); his sessions stay (KD-5). 400
   * VALIDATION_FAILED with `not_local_account`, `wrong_current_password` or `weak_password`.
   */
  async changeOwnPassword(
    userId: string,
    body: PasswordChangeBody,
  ): Promise<void> {
    const startedAt = Date.now();
    const user = await this.users.findById(userId);
    if (user?.passwordHash == null) {
      throw this.refuseOwnChange(
        userId,
        IdentityValidationReason.NOT_LOCAL_ACCOUNT,
      );
    }
    if (!(await verifyPassword(body.currentPassword, user.passwordHash))) {
      throw this.refuseOwnChange(
        userId,
        IdentityValidationReason.WRONG_CURRENT_PASSWORD,
      );
    }
    checkNewPassword(body.newPassword);
    const passwordHash = await hashPassword(body.newPassword);
    await this.db.transaction(async () => {
      await this.users.setPasswordHash(userId, passwordHash);
      await this.auditLog.record({
        kind: 'password_changed',
        actor: userId,
        objectType: 'user',
        objectId: userId,
        outcome: 'ok',
      });
    });
    this.logger.info('own password changed', {
      userId,
      outcome: 'ok',
      durationMs: Date.now() - startedAt,
    });
  }

  /** The user saves his own interface language (i18n KD-4); no audit: the language grants nothing. */
  async setOwnLanguage(userId: string, language: Language): Promise<void> {
    await this.users.setLanguage(userId, language);
  }

  /** The user's browser saves his time zone (turn-context KD-1); no audit: it grants nothing. */
  async setOwnTimeZone(userId: string, timeZone: string): Promise<void> {
    await this.users.setTimeZone(userId, timeZone);
  }

  /** The user saves his own theme, null — as in the organisation (theming KD-1); no audit: it grants nothing. */
  async setOwnTheme(userId: string, theme: ThemeId | null): Promise<void> {
    await this.users.setTheme(userId, theme);
  }

  /**
   * The user's own personal instruction, saved by the main chat's `set_personal_instructions` after he confirmed
   * its card (agent-guidance KD-8), in the caller's transaction; the call's `tool_result` is its audit. Only the
   * length is logged (AC-04.3).
   */
  async setOwnInstructions(userId: string, text: string): Promise<void> {
    await this.users.setInstructions(userId, text);
    this.logger.info('personal instructions saved', {
      userId,
      textChars: text.length,
      outcome: 'ok',
    });
  }

  /** The user has seen "What's new" up to this entry (news-and-tour KD-1); no audit: it grants nothing. */
  async setOwnNewsSeen(userId: string, newsSeenId: string): Promise<void> {
    await this.users.setNewsSeen(userId, newsSeenId);
  }

  /** The user finished or skipped the first-run tour (news-and-tour KD-1); no audit: it grants nothing. */
  async setOwnTourDone(userId: string): Promise<void> {
    await this.users.setTourDone(userId);
  }

  /** The user names the assistant, an empty name brings the default one back; no audit: it grants nothing. */
  async setOwnAssistantName(userId: string, name: string): Promise<void> {
    await this.users.setAssistantName(userId, name === '' ? null : name);
  }

  /** The user saves his own default notification level (live-feed KD-7); no audit: the level grants nothing. */
  async setOwnNotificationLevel(
    userId: string,
    level: NotificationLevel,
  ): Promise<void> {
    await this.users.setNotificationLevel(userId, level);
  }

  /** Logs a refused own change and gives its 400 answer; the password stays as it was (AC-33.4). */
  private refuseOwnChange(
    userId: string,
    reason: IdentityValidationReason,
  ): HttpException {
    this.logger.info('own password change refused', {
      userId,
      outcome: 'rejected',
      reason,
    });
    return httpError('VALIDATION_FAILED', reason);
  }

  /** The user, or 404 USER_NOT_FOUND: for a missing one and for an id that is not a UUID alike. */
  async findOr404(userId: string): Promise<IdentityUserRow> {
    const user = isUuid(userId) ? await this.users.findById(userId) : undefined;
    if (user === undefined) throw httpError('USER_NOT_FOUND');
    return user;
  }
}
