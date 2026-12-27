import { createHash, randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { shell } from 'electron';
import {
  DesktopExchangeBodySchema,
  desktopRedirectUri,
  type DesktopExchangeBody,
} from '@overture-os/contracts';
import type { Logger } from '@overture-os/common';

/** The browser sees the challenge. Only this process holds the verifier. */
export async function browserLogin(
  origin: string,
  signal: AbortSignal,
  logger: Logger,
): Promise<DesktopExchangeBody> {
  const state = randomBytes(32).toString('base64url');
  const verifier = randomBytes(32).toString('base64url');
  const challenge = createHash('sha256').update(verifier).digest('base64url');
  const server = createServer();
  try {
    server.listen(0, '127.0.0.1');
    await once(server, 'listening', { signal });
    const address = server.address();
    if (!address || typeof address === 'string')
      throw new Error('No login port');
    const redirectUri = desktopRedirectUri(address.port);
    const callback = new URL(redirectUri);
    const login = new URL('/desktop/login', origin);
    login.search = new URLSearchParams({
      port: callback.port,
      state,
      challenge,
    }).toString();

    return await new Promise<DesktopExchangeBody>((resolve, reject) => {
      signal.addEventListener('abort', () => reject(signal.reason), {
        once: true,
      });
      server.once('error', reject);
      server.on('request', (request, response) => {
        const url = URL.parse(request.url ?? '', callback);
        const body = DesktopExchangeBodySchema.safeParse({
          code: url?.searchParams.get('code'),
          redirectUri,
          verifier,
        });
        response.setHeader('Cache-Control', 'no-store');
        response.setHeader('Content-Type', 'text/plain; charset=utf-8');
        if (
          request.method !== 'GET' ||
          request.headers.host !== callback.host ||
          url?.origin !== callback.origin ||
          url.pathname !== callback.pathname ||
          url.searchParams.get('state') !== state ||
          !body.success
        ) {
          logger.info('desktop login callback refused');
          response.writeHead(400).end('Invalid sign-in request.');
          return;
        }
        response.end(
          'Return to Overture OS to continue. You can close this tab.',
        );
        resolve(body.data);
      });
      logger.info('opening desktop sign-in in the browser');
      void shell.openExternal(login.href).catch(reject);
    });
  } finally {
    server.close();
  }
}
