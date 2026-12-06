import type { LibraryRejectReason } from '@overture-os/contracts';
import type { AgentHolderIds } from '@overture-os/db';

type Refused<Reason extends LibraryRejectReason> = {
  readonly kind: 'refused';
  readonly reason: Reason;
};
type Allowed = { readonly kind: 'allowed' };

export interface AudienceInput {
  /** The one who shares is an administrator; else the record's owner or the plugin's lead without that right. */
  readonly isAdmin: boolean;
  readonly current: AgentHolderIds;
  readonly body: AgentHolderIds;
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
 * Who a personal record or a plugin is shared with (design-library.md KD-10; plugins KD-6, AC-15.2 – AC-15.5). "All
 * employees" is no holder — it has no membership rows — so choosing it is written as `everyone`. An administrator
 * sets any circle of existing roles and employees; an owner or a lead without that right changes only the
 * employees, "all" and the roles stay as they are (`admin_required`, answered 403 ADMIN_REQUIRED). A role or an
 * employee that does not exist — `holder_not_found`.
 */
export function decideAudience(
  input: AudienceInput,
):
  | (Allowed & { readonly holders: AgentHolderIds })
  | { readonly kind: 'admin_required' }
  | Refused<'holder_not_found'> {
  const { body, everyoneRoleId } = input;
  const holders: AgentHolderIds = {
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
