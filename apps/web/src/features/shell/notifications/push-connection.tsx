'use client';

import { useEffect } from 'react';
import { useLocale } from 'next-intl';
import { useStore } from 'zustand';
import { useShellServices } from '@/lib/shell/shell-services';

/**
 * Attention-push KD-2: mounted once in the shell, it connects the device whenever notifications are granted — on the
 * shell's opening, when the permission turns `granted` (so every "Turn on notifications" connects without its own
 * code) and when the interface language changes, so push texts follow it.
 */
export function PushConnection() {
  const { notifications } = useShellServices();
  const permission = useStore(notifications, (state) => state.permission);
  const locale = useLocale();

  useEffect(() => {
    if (permission === 'granted') void notifications.connect(locale);
  }, [notifications, permission, locale]);

  return null;
}
