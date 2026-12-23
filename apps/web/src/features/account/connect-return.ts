/**
 * The outcome of an OAuth connection the API hands back on `/account` (design-mcp-connect.md, Contract
 * Definitions): `?connected=<server>` or `?error=connect_failed[&server=<server>]`. The server
 * is absent when the return matched no connection request.
 */
export type ConnectReturn =
  | { readonly kind: 'connected'; readonly server: string }
  | { readonly kind: 'failed'; readonly server: string | null };

/**
 * The outcome of the administrator's own connection, handed back on `/admin/servers/<name>` (design-admin.md,
 * DC-9): `?connected=1`, `?error=connect_failed` or `?error=tools_failed`.
 */
export type AdminConnectReturn =
  'connected' | 'connect_failed' | 'tools_failed';

/** The server whose row an address of `/account` leads to; next to `error`, the server that failed to connect. */
export const SERVER_PARAM = 'server';

const RETURN_PARAMS = ['connected', 'error', SERVER_PARAM] as const;

function parseConnectReturn(params: URLSearchParams): ConnectReturn | null {
  const connected = params.get('connected');
  if (connected !== null && connected !== '')
    return { kind: 'connected', server: connected };
  if (params.get('error') === 'connect_failed') {
    const server = params.get(SERVER_PARAM);
    return {
      kind: 'failed',
      server: server === null || server === '' ? null : server,
    };
  }
  return null;
}

function parseAdminConnectReturn(
  params: URLSearchParams,
): AdminConnectReturn | null {
  if (params.get('connected') === '1') return 'connected';
  const error = params.get('error');
  if (error === 'connect_failed' || error === 'tools_failed') return error;
  return null;
}

/** Removes the parameters from the address; an address without them is left as it was. */
function dropParams(names: readonly string[]): void {
  const url = new URL(window.location.href);
  if (!names.some((name) => url.searchParams.has(name))) return;
  for (const name of names) url.searchParams.delete(name);
  // `null`, not the current state: Next's router takes an outside replace into its own address only when the
  // state lacks its marker, and otherwise puts the old query back on its next refresh (the language switch).
  window.history.replaceState(
    null,
    '',
    `${url.pathname}${url.search}${url.hash}`,
  );
}

/**
 * Reads the outcome from the address once and removes the return parameters, so a reload does not repeat it.
 * The address is left as it was when it carries no outcome.
 */
function takeReturn<Outcome>(
  parse: (params: URLSearchParams) => Outcome | null,
): Outcome | null {
  const outcome = parse(new URLSearchParams(window.location.search));
  if (outcome === null) return null;
  dropParams(RETURN_PARAMS);
  return outcome;
}

/** The row the address led to has the focus: without the parameter the same address leads to it again. */
export const dropServerParam = (): void => dropParams([SERVER_PARAM]);

/** The user's return on `/account`. */
export function takeConnectReturn(): ConnectReturn | null {
  return takeReturn(parseConnectReturn);
}

/** The administrator's return on the server's page. */
export function takeAdminConnectReturn(): AdminConnectReturn | null {
  return takeReturn(parseAdminConnectReturn);
}
