import {
  mcpConnectReturnOf,
  withoutMcpReturn,
  type McpConnectReturn,
} from '@overture-os/client';

/**
 * The outcome of the administrator's own connection, handed back on `/admin/servers/<name>` (design-admin.md,
 * DC-9): `?connected=1`, `?error=connect_failed` or `?error=tools_failed`.
 */
export type AdminConnectReturn =
  'connected' | 'connect_failed' | 'tools_failed';

function parseAdminConnectReturn(
  params: URLSearchParams,
): AdminConnectReturn | null {
  if (params.get('connected') === '1') return 'connected';
  const error = params.get('error');
  if (error === 'connect_failed' || error === 'tools_failed') return error;
  return null;
}

/** Takes the outcome of a sign-in off the page's address. */
export function dropConnectReturn(): void {
  const { pathname, search, hash } = window.location;
  // `null`, not the current state: Next's router takes an outside replace into its own address only when the
  // state lacks its marker, and otherwise puts the old query back on its next refresh (the language switch).
  window.history.replaceState(
    null,
    '',
    withoutMcpReturn(pathname + search + hash),
  );
}

/** Reads the outcome from the address once, so a reload does not repeat it; without one the address stays. */
function takeReturn<Outcome>(
  parse: (params: URLSearchParams) => Outcome | null,
): Outcome | null {
  const outcome = parse(new URLSearchParams(window.location.search));
  if (outcome !== null) dropConnectReturn();
  return outcome;
}

/** The user's return into a conversation. */
export const takeConnectReturn = (): McpConnectReturn | null =>
  takeReturn(mcpConnectReturnOf);

/** The administrator's return on the server's page. */
export const takeAdminConnectReturn = (): AdminConnectReturn | null =>
  takeReturn(parseAdminConnectReturn);
