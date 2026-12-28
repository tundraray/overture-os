import { createServer } from 'node:http';
import { once } from 'node:events';
import { randomBytes } from 'node:crypto';
import { shell } from 'electron';
import { desktopMcpCallback, type McpConnectTarget } from '@overture-os/client';

/** The browser completes OAuth with the workspace server. Only its outcome returns to this listener. */
export async function connectInBrowser(
  origin: string,
  target: McpConnectTarget,
  signal: AbortSignal,
): Promise<'connected' | 'failed'> {
  signal.throwIfAborted();
  const state = randomBytes(32).toString('base64url');
  const listener = createServer();
  try {
    listener.listen(0, '127.0.0.1');
    await once(listener, 'listening', { signal });
    const addr = listener.address();
    if (!addr || typeof addr === 'string')
      throw new Error('No connection port');
    const callback = desktopMcpCallback(addr.port);
    const start = new URL('/desktop/connect', origin);
    start.hash = new URLSearchParams({
      ...target,
      port: String(addr.port),
      state,
    }).toString();
    return await new Promise((resolve, reject) => {
      signal.throwIfAborted();
      signal.addEventListener('abort', () => reject(signal.reason), {
        once: true,
      });
      listener.once('error', reject);
      listener.on('request', (request, response) => {
        const url = URL.parse(request.url ?? '', callback);
        const outcome = url?.searchParams.get('outcome');
        response.setHeader('Cache-Control', 'no-store');
        response.setHeader('Content-Type', 'text/plain; charset=utf-8');
        if (
          request.method !== 'GET' ||
          request.headers.host !== callback.host ||
          url === null ||
          url.origin !== callback.origin ||
          url.pathname !== callback.pathname ||
          url.searchParams.get('state') !== state ||
          (outcome !== 'connected' && outcome !== 'failed')
        ) {
          response.writeHead(400).end('Invalid connection response.');
          return;
        }
        response.end(
          'Return to Overture OS to continue. You can close this tab.',
        );
        resolve(outcome);
      });
      void shell.openExternal(start.href).catch(reject);
    });
  } finally {
    listener.close();
  }
}
