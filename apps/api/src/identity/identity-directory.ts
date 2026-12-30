import { Injectable } from '@nestjs/common';

import { UserStatusSchema } from '@overture-os/contracts';
import {
  IdentityRolesRepository,
  IdentityUsersRepository,
  type LibraryViewer,
} from '@overture-os/db';

import { isUuid } from '../common/is-uuid';
import { personName } from '../common/person-name';

/** Role ids and user ids, read together. */
export interface HolderIds {
  readonly roleIds: readonly string[];
  readonly userIds: readonly string[];
}

/** A role as another module shows it. */
export interface RoleName {
  readonly id: string;
  readonly name: string;
}

/** A user as another module shows him: the name, or else the email, and whether he is on. */
export interface UserName {
  readonly id: string;
  readonly name: string;
  readonly active: boolean;
}

/** The rights of a user as his session reads them (`AuthUser`). */
export interface UserRights {
  readonly isAdmin: boolean;
  readonly trainOwn: boolean;
  readonly trainAny: boolean;
  readonly managePlugins: boolean;
}

function uniqueUuids(ids: readonly string[]): string[] {
  return [...new Set(ids)].filter(isUuid);
}

/**
 * The user for `access` and the owner check (design-identity.md, Contract
 * Definitions): read at each call, no cache, so a changed role or status counts from the next call.
 * An id that is not a UUID (owners left by the old development stub and `e2e-…` owners in the shared database) names nobody and
 * never reaches Postgres.
 */
@Injectable()
export class IdentityDirectory {
  constructor(
    private readonly users: IdentityUsersRepository,
    private readonly roles: IdentityRolesRepository,
  ) {}

  /** Ids of the roles the user holds at the moment of the call, "All users" among them; none for an unknown user. */
  async rolesOf(userId: string): Promise<string[]> {
    if (!isUuid(userId)) return [];
    const roles = await this.roles.ofUser(userId);
    return roles.map((role) => role.id);
  }

  /** Whether the user is on; `false` for an unknown one. */
  async isActive(userId: string): Promise<boolean> {
    if (!isUuid(userId)) return false;
    const user = await this.users.findById(userId);
    return user?.status === UserStatusSchema.enum.active;
  }

  /** Who looks: enabled or not and his roles now, read at every operation. */
  async viewerOf(id: string): Promise<LibraryViewer> {
    // One after another: inside a caller's transaction (a schedule's chip) every read shares one client.
    const active = await this.isActive(id);
    const roleIds = await this.rolesOf(id);
    return { id, active, roleIds };
  }

  /**
   * The user's admin, training and plugin rights now, by the rule of the session; none for an unknown one
   * (trainer-continue design-server.md, KD-1).
   */
  async rightsOf(userId: string): Promise<UserRights> {
    const rights = isUuid(userId) ? await this.users.rights(userId) : undefined;
    return (
      rights ?? {
        isAdmin: false,
        trainOwn: false,
        trainAny: false,
        managePlugins: false,
      }
    );
  }

  /** Of the roles and users named, those that exist; an id that is not a UUID names nobody. */
  async existing(
    ids: HolderIds,
  ): Promise<{ roleIds: string[]; userIds: string[] }> {
    const [roles, users] = await Promise.all([
      this.roles.names(ids.roleIds.filter(isUuid)),
      this.users.names(ids.userIds.filter(isUuid)),
    ]);
    return {
      roleIds: roles.map((role) => role.id),
      userIds: users.map((user) => user.id),
    };
  }

  /**
   * The names of the roles named, in the database's order of names; a missing role and an id that is
   * not a UUID are left out.
   */
  roleNames(roleIds: readonly string[]): Promise<RoleName[]> {
    return this.roles.names(uniqueUuids(roleIds));
  }

  /** The same for users, each with whether he is on. */
  async userNames(userIds: readonly string[]): Promise<UserName[]> {
    const users = await this.users.names(uniqueUuids(userIds));
    return users.map(({ id, name, email, status }) => ({
      id,
      name: personName(name, email),
      active: status === UserStatusSchema.enum.active,
    }));
  }
}
