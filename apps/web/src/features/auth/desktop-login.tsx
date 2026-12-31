'use client';

import { useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';

import {
  describeApiError,
  isApiRequestError,
  userApi,
} from '@overture-os/client';
import {
  IdentityErrorCode,
  type CurrentUser,
  type DesktopAuthorizeBody,
  type DesktopLoginQuery,
} from '@overture-os/contracts';
import { Button } from '@overture-os/ui';

import { logger } from '@/lib/logger';

import { authApi } from './auth-api';
import { loginPath } from './login-reason';

export function DesktopLogin({
  request,
}: {
  request: DesktopLoginQuery | null;
}) {
  const t = useTranslations('login.desktop');

  const [account, setAccount] = useState<CurrentUser | 'loading' | 'failed'>(
    'loading',
  );

  const [submission, setSubmission] = useState<'idle' | 'pending' | 'changed'>(
    'idle',
  );

  const pending = submission === 'pending';

  useEffect(() => {
    if (!request || account !== 'loading') return;

    let active = true;

    userApi.me().then(
      (user) => {
        if (active) setAccount(user);
      },
      (error: unknown) => {
        if (!active) return;
        if (isApiRequestError(error) && error.status === 401) {
          window.location.replace(
            loginPath({
              reason:
                error.code === IdentityErrorCode.ACCOUNT_DISABLED
                  ? 'disabled'
                  : undefined,
              next: window.location.pathname + window.location.search,
            }),
          );

          return;
        }

        logger.error(
          'desktop sign-in account read failed',
          describeApiError(error),
        );

        setAccount('failed');
      },
    );

    return () => {
      active = false;
    };
  }, [request, account]);

  async function confirm(body: DesktopAuthorizeBody) {
    setSubmission('pending');

    try {
      const { callbackUrl } = await authApi.authorizeDesktop(body);
      window.location.replace(callbackUrl);
    } catch (error) {
      const details = describeApiError(error);
      if (details.status && details.status < 500) {
        logger.info('desktop sign-in refused', details);
      } else {
        logger.error('desktop sign-in failed', details);
      }
      if (details.code === IdentityErrorCode.ACCOUNT_CHANGED) {
        setSubmission('changed');
        setAccount('loading');
        return;
      }

      setAccount('failed');
    }
  }

  if (!request || account === 'failed') {
    return (
      <p role="alert" className="text-body text-destructive">
        {t('failed')}
      </p>
    );
  }
  if (account === 'loading') {
    return (
      <p role="status" className="text-body text-muted-foreground">
        {t('loading')}
      </p>
    );
  }

  return (
    <>
      {submission === 'changed' && (
        <p role="status" className="text-center text-body">
          {t('changed')}
        </p>
      )}
      <div className="text-center text-body wrap-anywhere">
        {account.name && <p className="font-medium">{account.name}</p>}
        <p className="text-muted-foreground">{account.email}</p>
      </div>
      <Button
        disabled={pending}
        onClick={() => confirm({ ...request, confirmedUserId: account.id })}
      >
        {t(pending ? 'pending' : 'confirm')}
      </Button>
      <p className="text-center text-ui text-muted-foreground">{t('hint')}</p>
    </>
  );
}
