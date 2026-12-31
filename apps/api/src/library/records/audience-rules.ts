import type {
  ItemAudienceBody,
  LibraryRejectReason,
} from '@overture-os/contracts';

type Holders = ItemAudienceBody['roles'];

export interface AudienceInput {
  /** The one who shares is an administrator; else the owner of what is shared or the plugin's lead without that right. */
  readonly isAdmin: boolean;
  readonly current: ItemAudienceBody;
  readonly body: ItemAudienceBody;
  /** Of the body's roles and users, those that exist. */
  readonly existingRoleIds: readonly string[];
  readonly existingUserIds: readonly string[];
  /** The built-in "All users" role. */
  readonly everyoneRoleId: string;
}

const sameHolders = (a: Holders, b: Holders): boolean => {
  const levels = new Map(b.map(({ id, level }) => [id, level]));
  return (
    a.length === b.length &&
    a.every(({ id, level }) => levels.get(id) === level)
  );
};

/**
 * Who a personal record, a plugin, a document, a file or a project is shared with, each holder with his level.
 * "All users" is no holder — it has no membership rows — so choosing it is written as `everyone`. An administrator sets
 * any circle of existing roles and users; an owner or a lead without that right changes only the users, "all" and the
 * roles stay as they are, their levels too (`admin_required`, answered 403 ADMIN_REQUIRED). A role or a user that does
 * not exist — `holder_not_found`.
 */
export function decideAudience(input: AudienceInput):
  | { readonly kind: 'allowed'; readonly holders: ItemAudienceBody }
  | { readonly kind: 'admin_required' }
  | {
      readonly kind: 'refused';
      readonly reason: Extract<LibraryRejectReason, 'holder_not_found'>;
    } {
  const { body, current, everyoneRoleId } = input;

  const holders: ItemAudienceBody = {
    everyone:
      body.everyone ??
      body.roles.find(({ id }) => id === everyoneRoleId)?.level ??
      null,
    roles: body.roles.filter(({ id }) => id !== everyoneRoleId),
    users: body.users,
  };

  if (
    !input.isAdmin &&
    (holders.everyone !== current.everyone ||
      !sameHolders(holders.roles, current.roles))
  ) {
    return { kind: 'admin_required' };
  }

  const roles = new Set(input.existingRoleIds);
  const users = new Set(input.existingUserIds);

  const missing =
    holders.roles.some(({ id }) => !roles.has(id)) ||
    holders.users.some(({ id }) => !users.has(id));

  return missing
    ? { kind: 'refused', reason: 'holder_not_found' }
    : { kind: 'allowed', holders };
}
