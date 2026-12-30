'use client';

import { useEffect } from 'react';
import { useStore } from 'zustand';

import { useAppPlatform } from '../../app-platform';
import { useShellServices } from '../../lib/shell/shell-services';

/**
 * AP-06 (attention-push KD-6): mounted once in the shell, it keeps the count of waiting decisions current and marks the
 * app's icon with it.
 */
export function AttentionIcon() {
  const { awaitingCount } = useShellServices();
  const { AttentionMark } = useAppPlatform();
  const count = useStore(awaitingCount, (state) => state.count);

  useEffect(() => awaitingCount.follow(), [awaitingCount]);

  return <AttentionMark count={count} />;
}
