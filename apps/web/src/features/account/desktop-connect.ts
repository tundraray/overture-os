import {
  describeApiError,
  desktopMcpCallback,
  DesktopMcpReturnSchema,
  mcpConnectUrl,
  threadsApiClient,
  userApi,
  type DesktopMcpReturn,
  type McpConnectReturn,
} from '@overture-os/client';
import {
  ACCOUNT_PATH,
  AGENTS_CONNECT_CONFIRMATION,
  McpConnectCardSchema,
  threadPath,
} from '@overture-os/contracts';

import { logger } from '@/lib/logger';

const key = 'desktop-mcp-return';

export function rememberDesktopConnect(request: DesktopMcpReturn) {
  sessionStorage.setItem(key, JSON.stringify(request));
}

export function readDesktopConnect(): DesktopMcpReturn | null {
  try {
    const raw = sessionStorage.getItem(key);
    if (!raw) return null;

    const parsed = DesktopMcpReturnSchema.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

/** The address that tells Desktop the outcome; the tab holds the request no longer. */
export function desktopConnectResult(
  request: DesktopMcpReturn,
  kind: McpConnectReturn['kind'],
) {
  sessionStorage.removeItem(key);
  const callback = desktopMcpCallback(request.port);

  callback.search = new URLSearchParams({
    state: request.state,
    outcome: kind,
  }).toString();

  return callback.href;
}

const isSignedIn = async (userId: string): Promise<boolean> =>
  (await userApi.me()).id === userId;

/** Whether the conversation still waits on the card with this server's sign-in. */
async function cardIsOpen({
  threadId,
  decisionId,
  server,
}: Extract<DesktopMcpReturn, { from: 'card' }>): Promise<boolean> {
  const view = await threadsApiClient.getConversation(threadId, {});

  const card = view.decisions.find(
    (row) =>
      row.decisionId === decisionId &&
      row.kind === AGENTS_CONNECT_CONFIRMATION &&
      row.status === 'open',
  );

  const content = McpConnectCardSchema.safeParse(card?.content);
  return (
    content.success &&
    content.data.server === server &&
    content.data.mode === 'oauth'
  );
}

/**
 * Where the browser goes for a sign-in Desktop asked for: to the connect route, or back with a failure when the card
 * is closed or another employee is signed in here.
 */
export async function desktopConnectAddress(
  request: DesktopMcpReturn,
): Promise<string> {
  let reason: 'another_user' | 'card_closed' | null = null;
  if (!(await isSignedIn(request.userId))) {
    reason = 'another_user';
  } else if (request.from === 'card' && !(await cardIsOpen(request))) {
    reason = 'card_closed';
  }
  if (reason !== null) {
    logger.warn('desktop connect: refused', {
      reason,
      from: request.from,
      server: request.server,
    });

    return desktopConnectResult(request, 'failed');
  }

  return mcpConnectUrl(
    request.server,
    request.from === 'card' ? request.decisionId : undefined,
  );
}

/**
 * The request of Desktop this outcome belongs to; the tab holds it no longer. The API returns a card's sign-in to its
 * conversation, or to "My access" when the card has closed or no connection request was found; only the last answer
 * names no server.
 */
export function takeDesktopConnect(
  path: string,
  { server }: McpConnectReturn,
): DesktopMcpReturn | null {
  const request = readDesktopConnect();
  if (!request) return null;

  const onAccount = path === ACCOUNT_PATH;

  const inConversation =
    request.from === 'card' && path === threadPath(request.threadId);

  const own =
    server === null
      ? onAccount
      : server === request.server && (onAccount || inConversation);

  if (!own) return null;

  sessionStorage.removeItem(key);
  return request;
}

/**
 * The address that hands the outcome of a taken request to Desktop; nothing when another employee has signed in to
 * this browser since Desktop asked, or who is signed in could not be read.
 */
export async function desktopReturnAddress(
  request: DesktopMcpReturn,
  kind: McpConnectReturn['kind'],
): Promise<string | null> {
  try {
    if (!(await isSignedIn(request.userId))) return null;
  } catch (error) {
    logger.error('desktop connect: account read failed', {
      server: request.server,
      ...describeApiError(error),
    });

    return null;
  }

  return desktopConnectResult(request, kind);
}
