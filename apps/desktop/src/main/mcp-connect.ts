import type { Logger } from '@overture-os/common';
import { desktopMcpCallback, type McpConnectTarget } from '@overture-os/client';
import { browserAnswer } from './browser-answer';

/** The browser completes OAuth with the workspace server. Only its outcome returns to this listener. */
export function connectInBrowser(
  origin: string,
  target: McpConnectTarget,
  signal: AbortSignal,
  logger: Logger,
): Promise<'connected' | 'failed'> {
  return browserAnswer({
    purpose: 'connection',
    callbackUrl: (port) => desktopMcpCallback(port).href,
    startUrl: (listener) => {
      const start = new URL('/desktop/connect', origin);
      start.hash = new URLSearchParams({ ...target, ...listener }).toString();
      return start;
    },
    read: (query) => {
      const outcome = query.get('outcome');
      return outcome === 'connected' || outcome === 'failed'
        ? outcome
        : undefined;
    },
    signal,
    logger,
  });
}
