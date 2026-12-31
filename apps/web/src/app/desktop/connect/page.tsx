'use client';

import { useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';

import {
  describeApiError,
  DesktopMcpReturnSchema,
  isApiRequestError,
} from '@overture-os/client';

import {
  desktopConnectAddress,
  desktopConnectResult,
  readDesktopConnect,
  rememberDesktopConnect,
} from '@/features/account/desktop-connect';
import { loginPath } from '@/features/auth/login-reason';
import { logger } from '@/lib/logger';

export default function DesktopConnectPage() {
  const t = useTranslations();
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const params = new URLSearchParams(window.location.hash.slice(1));
    let active = true;

    async function start() {
      const parsed = DesktopMcpReturnSchema.safeParse(
        params.size
          ? { ...Object.fromEntries(params), port: Number(params.get('port')) }
          : readDesktopConnect(),
      );

      if (!parsed.success) {
        logger.warn('desktop connect: refused', {
          reason: 'invalid_request',
          fields: parsed.error.issues.map(({ path }) => path.join('.')),
        });

        setFailed(true);
        return;
      }

      const request = parsed.data;

      try {
        rememberDesktopConnect(request);
        const address = await desktopConnectAddress(request);
        if (active) window.location.replace(address);
      } catch (error) {
        if (!active) return;
        if (isApiRequestError(error) && error.status === 401) {
          window.location.replace(
            loginPath({
              next: window.location.pathname,
            }),
          );
        } else {
          // No `error` field: Sentry would add this page's address with `state`.
          logger.error('desktop connect: failed', {
            from: request.from,
            server: request.server,
            ...describeApiError(error),
            errorName: error instanceof Error ? error.name : typeof error,
          });

          window.location.replace(desktopConnectResult(request, 'failed'));
        }
      }
    }

    void start();

    return () => {
      active = false;
    };
  }, []);

  return (
    <main className="grid min-h-svh place-items-center">
      <p role="status">
        {t(
          failed
            ? 'account.connections.connectFailedUnknown'
            : 'login.desktop.loading',
        )}
      </p>
    </main>
  );
}
