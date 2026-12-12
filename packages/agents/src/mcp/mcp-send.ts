import type { McpAccounts } from './mcp-accounts';
import type { McpAnswer, McpAuth } from './mcp-client';

/** Where one request goes and with whose credentials: the server's address and the owner's token. */
interface McpOwnerConnection {
  readonly url: string;
  readonly auth: McpAuth;
}

/**
 * The one way a request reaches a server as the owner (KD-5): his credentials are read just before it; without
 * an account it is `auth_required` and reaches no server (DC-3); an `oauth` request that ends `auth_required`
 * loses the account it used. A server removed or switched off meanwhile is `server_gone`, and nothing is sent
 * (DC-2). The model's calls and the widgets' requests (chat-forms KD-6) both go out through it.
 */
export async function sendAsOwner<T>(
  accounts: Pick<McpAccounts, 'credentialsFor'>,
  target: { readonly server: string; readonly ownerId: string },
  send: (connection: McpOwnerConnection) => Promise<McpAnswer<T>>,
): Promise<McpAnswer<T> | { readonly kind: 'server_gone' }> {
  const credentials = await accounts.credentialsFor(
    target.server,
    target.ownerId,
    'call',
  );
  if (credentials.kind !== 'ready') return credentials;
  const answer = await send({ url: credentials.url, auth: credentials.auth });
  if (answer.kind === 'auth_required') await credentials.rejected();
  return answer;
}
