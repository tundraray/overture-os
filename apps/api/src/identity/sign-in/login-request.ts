import type { Logger } from '@overture-os/common';
import type {
  IdentityProvidersRepository,
  NewIdentityLoginRequestRow,
} from '@overture-os/db';

/** Sign-in requests and the browser's provider cookie share the same lifetime. */
export const LOGIN_REQUEST_TTL_MS = 10 * 60 * 1000;

export async function issueLoginRequest(
  providers: IdentityProvidersRepository,
  logger: Logger,
  request: NewIdentityLoginRequestRow,
): Promise<string> {
  const expired = await providers.deleteExpiredLoginRequests();
  if (expired > 0) {
    logger.debug('expired sign-in requests deleted', { count: expired });
  }

  return providers.insertLoginRequest({
    ...request,
    expiresAt: new Date(Date.now() + LOGIN_REQUEST_TTL_MS),
  });
}
