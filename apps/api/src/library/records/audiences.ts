import { Injectable } from '@nestjs/common';

import {
  ItemLevelSchema,
  type ItemAudience,
  type ItemAudienceBody,
} from '@overture-os/contracts';
import {
  IdentityRolesRepository,
  SharesRepository,
  type SharedSubject,
} from '@overture-os/db';

import { apiError, httpError } from '../../common/api-error';
import { IdentityDirectory } from '../../identity/identity-directory';

import { decideAudience } from './audience-rules';

/** The holders of whatever is shared: a personal record, a plugin, a document, a file or a project. */
@Injectable()
export class Audiences {
  constructor(
    private readonly shares: SharesRepository,
    private readonly identity: IdentityDirectory,
    private readonly roles: IdentityRolesRepository,
  ) {}

  /** The subject's circle of holders, each with his level. */
  async of(subject: SharedSubject): Promise<ItemAudienceBody> {
    const rows = await this.shares.holders(subject);
    return {
      everyone: rows.find((row) => row.everyone)?.level ?? null,
      roles: rows.flatMap(({ roleId, level }) =>
        roleId === null ? [] : [{ id: roleId, level }],
      ),
      users: rows.flatMap(({ userId, level }) =>
        userId === null ? [] : [{ id: userId, level }],
      ),
    };
  }

  /** The circle with the names of its holders, by name. */
  async named({
    everyone,
    roles,
    users,
  }: ItemAudienceBody): Promise<ItemAudience> {
    const [roleNames, userNames] = await Promise.all([
      this.identity.roleNames(roles.map(({ id }) => id)),
      this.identity.userNames(users.map(({ id }) => id)),
    ]);

    return {
      everyone,
      roles: withLevels(roleNames, roles),
      users: withLevels(userNames, users),
    };
  }

  /**
   * Replaces the circle by the rule of {@link decideAudience}, in the caller's transaction: 403 ADMIN_REQUIRED, 422
   * RECORD_REJECTED `holder_not_found`. The caller has checked that the actor may share the subject.
   */
  async replace(change: {
    readonly isAdmin: boolean;
    readonly subject: SharedSubject;
    readonly body: ItemAudienceBody;
  }): Promise<{
    readonly before: ItemAudienceBody;
    readonly after: ItemAudienceBody;
  }> {
    const { isAdmin, subject, body } = change;
    const before = await this.of(subject);

    const existing = await this.identity.existing({
      roleIds: body.roles.map(({ id }) => id),
      userIds: body.users.map(({ id }) => id),
    });

    const decision = decideAudience({
      isAdmin,
      current: before,
      body,
      existingRoleIds: existing.roleIds,
      existingUserIds: existing.userIds,
      everyoneRoleId: await this.roles.builtinId('everyone'),
    });

    if (decision.kind === 'admin_required') throw httpError('ADMIN_REQUIRED');
    if (decision.kind === 'refused') {
      throw httpError('RECORD_REJECTED', decision.reason);
    }

    await this.shares.replace(subject, decision.holders);
    return { before, after: decision.holders };
  }
}

function withLevels(
  names: readonly { readonly id: string; readonly name: string }[],
  holders: ItemAudienceBody['roles'],
): ItemAudience['roles'] {
  return names.flatMap(({ id, name }) =>
    holders
      .filter((holder) => holder.id === id)
      .map(({ level }) => ({ id, name, level })),
  );
}

/** What is only viewed, a file or a project, takes no other level: 400 VALIDATION_FAILED. */
export function assertViewOnly({
  everyone,
  roles,
  users,
}: ItemAudienceBody): void {
  const { view } = ItemLevelSchema.enum;
  if (
    [everyone ?? view, ...[...roles, ...users].map(({ level }) => level)].some(
      (level) => level !== view,
    )
  ) {
    throw apiError(400, 'VALIDATION_FAILED', [
      `level: only the level ${view} is allowed`,
    ]);
  }
}
