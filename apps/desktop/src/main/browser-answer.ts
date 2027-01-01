import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { shell } from 'electron';

import type { Logger } from '@overture-os/common';

/** Opens a page in the browser and waits on a one-time local address for its only valid answer. */
export async function browserAnswer<T>({
  purpose,
  callbackUrl,
  startUrl,
  read,
  signal,
  logger,
}: {
  /** Names the round trip in the log. */
  purpose: 'sign-in' | 'connection';
  callbackUrl: (port: number) => string;
  startUrl: (listener: { port: string; state: string }) => URL;
  /** The answer in the callback's query; undefined refuses it. */
  read: (query: URLSearchParams, callbackUrl: string) => T | undefined;
  signal: AbortSignal;
  logger: Logger;
}): Promise<T> {
  signal.throwIfAborted();
  const state = randomBytes(32).toString('base64url');
  const server = createServer();

  try {
    server.listen(0, '127.0.0.1');
    await once(server, 'listening', { signal });
    const address = server.address();
    if (!address || typeof address === 'string') {
      throw new Error(`No port for ${purpose}`);
    }

    const returnTo = callbackUrl(address.port);
    const callback = new URL(returnTo);

    return await new Promise<T>((resolve, reject) => {
      signal.throwIfAborted();

      signal.addEventListener('abort', () => reject(signal.reason), {
        once: true,
      });

      server.once('error', reject);

      server.on('request', (request, response) => {
        response.setHeader('Cache-Control', 'no-store');
        response.setHeader('Content-Type', 'text/plain; charset=utf-8');
        const url = URL.parse(request.url ?? '', callback);

        const answer =
          request.method === 'GET' &&
          request.headers.host === callback.host &&
          url?.origin === callback.origin &&
          url.pathname === callback.pathname &&
          url.searchParams.get('state') === state
            ? read(url.searchParams, returnTo)
            : undefined;

        if (answer === undefined) {
          logger.info('desktop browser callback refused', { purpose });
          response.writeHead(400).end('Invalid request.');
          return;
        }

        response.end(
          'Return to Overture OS to continue. You can close this tab.',
        );

        resolve(answer);
      });

      logger.info('desktop browser page opening', { purpose });

      void shell
        .openExternal(startUrl({ port: callback.port, state }).href)
        .catch(reject);
    });
  } finally {
    server.close();
  }
}
