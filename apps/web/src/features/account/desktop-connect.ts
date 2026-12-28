import {
  DesktopMcpReturnSchema,
  desktopMcpCallback,
  threadPath,
  type DesktopMcpReturn,
} from '@overture-os/client';
import type { ConnectReturn } from './connect-return';

const key = 'desktop-mcp-return';

export function rememberDesktopConnect(request: DesktopMcpReturn) {
  sessionStorage.setItem(key, JSON.stringify(request));
}

export function desktopConnectResult(
  request: DesktopMcpReturn,
  kind: ConnectReturn['kind'],
) {
  const callback = desktopMcpCallback(request.port);
  callback.search = new URLSearchParams({
    state: request.state,
    outcome: kind,
  }).toString();
  return callback.href;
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

export function takeDesktopConnect(
  path: string,
  outcome: ConnectReturn,
): string | null {
  const request = readDesktopConnect();
  if (!request) return null;
  if (
    path !== threadPath(request.threadId) ||
    outcome.server !== request.server
  )
    return null;
  sessionStorage.removeItem(key);
  return desktopConnectResult(request, outcome.kind);
}
