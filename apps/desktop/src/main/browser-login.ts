import { createHash, randomBytes } from 'node:crypto';

import type { Logger } from '@overture-os/common';
import {
  DesktopExchangeBodySchema,
  desktopRedirectUri,
  type DesktopExchangeBody,
} from '@overture-os/contracts';

import { browserAnswer } from './browser-answer';

/** The browser sees the challenge. Only this process holds the verifier. */
export function browserLogin(
  origin: string,
  installationId: string,
  signal: AbortSignal,
  logger: Logger,
): Promise<DesktopExchangeBody> {
  const verifier = randomBytes(32).toString('base64url');
  const challenge = createHash('sha256').update(verifier).digest('base64url');
  return browserAnswer({
    purpose: 'sign-in',
    callbackUrl: desktopRedirectUri,
    startUrl: (listener) => {
      const login = new URL('/desktop/login', origin);
      login.search = new URLSearchParams({ ...listener, challenge }).toString();
      return login;
    },
    read: (query, redirectUri) =>
      DesktopExchangeBodySchema.safeParse({
        code: query.get('code'),
        redirectUri,
        verifier,
        installationId,
      }).data,
    signal,
    logger,
  });
}
