import { IdentityErrorCode } from '@overture-os/contracts';

import { loginPath } from '@/features/auth/login-reason';

/**
 * Sends the tab to /login after a 401, with the reason and the current page as `next`.
 * A full page load drops every in-memory store of the signed-out session.
 */
export function redirectToLogin(code: string | undefined): void {
  const reason =
    code === IdentityErrorCode.ACCOUNT_DISABLED ? 'disabled' : 'expired';

  const { pathname, search } = window.location;
  window.location.assign(loginPath({ reason, next: `${pathname}${search}` }));
}
