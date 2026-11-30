import type { LibraryRejectReason } from '@overture-os/contracts';

type Refused<Reason extends LibraryRejectReason> = {
  readonly kind: 'refused';
  readonly reason: Reason;
};
type Allowed = { readonly kind: 'allowed' };

/** The holders of a plugin by id: "all", roles, employees. */
export interface PluginHolders {
  readonly everyone: boolean;
  readonly roleIds: readonly string[];
  readonly userIds: readonly string[];
}

export interface PluginAudienceInput {
  /** The one who shares is an administrator; else he is the plugin's lead without that right. */
  readonly isAdmin: boolean;
  readonly current: PluginHolders;
  readonly body: PluginHolders;
  /** Of the body's roles and users, those that exist. */
  readonly existingRoleIds: readonly string[];
  readonly existingUserIds: readonly string[];
  /** The built-in "All employees" role. */
  readonly everyoneRoleId: string;
}

const sameSet = (a: readonly string[], b: readonly string[]): boolean => {
  const left = new Set(a);
  const right = new Set(b);
  return left.size === right.size && [...left].every((id) => right.has(id));
};

/**
 * Who a plugin is shared with (plugins design-plugins.md, KD-6; AC-15.2 – AC-15.4). "All employees" is no holder —
 * it has no membership rows — so choosing it is written as `everyone`. An administrator sets any circle of existing
 * roles and employees; a lead without that right changes only the employees, "all" and the roles stay as they are
 * (`admin_required`, answered 403 ADMIN_REQUIRED). A role or an employee that does not exist — `holder_not_found`.
 */
export function decidePluginAudience(
  input: PluginAudienceInput,
):
  | (Allowed & { readonly holders: PluginHolders })
  | { readonly kind: 'admin_required' }
  | Refused<'holder_not_found'> {
  const { body, everyoneRoleId } = input;
  const holders: PluginHolders = {
    everyone: body.everyone || body.roleIds.includes(everyoneRoleId),
    roleIds: body.roleIds.filter((roleId) => roleId !== everyoneRoleId),
    userIds: body.userIds,
  };
  if (
    !input.isAdmin &&
    (holders.everyone !== input.current.everyone ||
      !sameSet(holders.roleIds, input.current.roleIds))
  )
    return { kind: 'admin_required' };
  const roles = new Set(input.existingRoleIds);
  const users = new Set(input.existingUserIds);
  const missing =
    holders.roleIds.some((roleId) => !roles.has(roleId)) ||
    holders.userIds.some((userId) => !users.has(userId));
  return missing
    ? { kind: 'refused', reason: 'holder_not_found' }
    : { kind: 'allowed', holders };
}
