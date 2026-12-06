'use client';

import { useEffect } from 'react';
import { useStore } from 'zustand';
import { useShellServices } from '@/lib/shell/shell-services';

/** The tab icon with the attention dot (app-icon.md, state "Waiting for you"). */
const ATTENTION_ICON = '/icon-attention.svg';

/**
 * AP-06 (attention-push KD-6): mounted once in the shell, it keeps the count of waiting decisions current and, while
 * it is above zero, renders a second tab icon link, which React lifts into `<head>` after the app's own icon. The dot
 * appears and goes with the count, at once.
 */
export function AttentionIcon() {
  const { awaitingCount } = useShellServices();
  const count = useStore(awaitingCount, (state) => state.count);

  useEffect(() => awaitingCount.follow(), [awaitingCount]);

  return count > 0 ? (
    <link rel="icon" href={ATTENTION_ICON} type="image/svg+xml" />
  ) : null;
}
