'use client';

import { useEffect } from 'react';
import { useStore } from 'zustand';

import { useShellServices } from './shell-services';

/** `unknown` until `GET /api/auth/me` answers; `denied` also after a 403 `ADMIN_REQUIRED` (KD-2). */
export type AdminRight = 'unknown' | 'admin' | 'denied';

/** The administrator right from the shell's one `CurrentUser`, the value the user menu reads too. */
export function useAdminRight(): AdminRight {
  const { currentUser } = useShellServices();
  const user = useStore(currentUser, (current) => current.user);

  useEffect(() => {
    currentUser.load();
  }, [currentUser]);

  if (user === null) return 'unknown';
  return user.isAdmin ? 'admin' : 'denied';
}
