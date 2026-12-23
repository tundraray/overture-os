import { ExpiryWarning, type McpAccountRow } from '@overture-os/db';

/** The user is warned this long before the known end of a connection. */
const WARNING_BEFORE_END_MS = 24 * 60 * 60 * 1000;

/** An account that still holds its token; one without it is a connection that has ended. */
export type ConnectedAccount = McpAccountRow & { readonly accessToken: string };

export function isConnected(
  account: McpAccountRow | undefined,
): account is ConnectedAccount {
  return account !== undefined && account.accessToken !== null;
}

type AccessTerm = Pick<McpAccountRow, 'refreshToken' | 'expiresAt'>;

/** When the connection itself ends, if that is known: with a refresh token `expiresAt` is the end of one token only. */
export function knownEnd({ refreshToken, expiresAt }: AccessTerm): Date | null {
  return refreshToken === null ? expiresAt : null;
}

/** A connection whose known end comes by this moment is due for its warning at `now`. */
export function warnedBy(now: Date): Date {
  return new Date(now.getTime() + WARNING_BEFORE_END_MS);
}

/** The warning of a connection saved at `now`: planned only when its known end is more than 24 hours away. */
export function plannedWarning(
  term: AccessTerm,
  now: Date,
): typeof ExpiryWarning.planned | null {
  const end = knownEnd(term);
  return end !== null && end > warnedBy(now) ? ExpiryWarning.planned : null;
}
