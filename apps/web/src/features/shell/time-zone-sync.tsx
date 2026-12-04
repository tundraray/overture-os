'use client';

import { useEffect, useRef } from 'react';
import { useStore } from 'zustand';
import { authApi } from '@/features/auth/auth-api';
import type { CurrentUserStore } from '@/features/auth/current-user';
import { describeApiError } from '@/lib/api/api-request';
import { logger } from '@/lib/logger';

/**
 * Turn-context KD-7: the server stamps every step with the employee's zone, and only the browser knows it.
 * Once the employee is read and the browser's zone differs from the saved one, it is saved — once per
 * shell mount, so the next message already carries it. A refusal is only logged: the employee has no
 * screen for the zone.
 */
export function TimeZoneSync({
  currentUser,
}: {
  currentUser: CurrentUserStore;
}) {
  const user = useStore(currentUser, (state) => state.user);
  const decided = useRef(false);

  useEffect(() => {
    currentUser.load();
  }, [currentUser]);

  useEffect(() => {
    if (decided.current || user === null) return;
    decided.current = true;
    const browserZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    if (browserZone === user.timeZone) return;
    logger.info('time zone: browser zone differs from the profile, saving', {
      saved: user.timeZone,
      browser: browserZone,
    });
    authApi.saveTimeZone(browserZone).catch((error: unknown) => {
      logger.error('time zone: save failed', describeApiError(error));
    });
  }, [user]);

  return null;
}
