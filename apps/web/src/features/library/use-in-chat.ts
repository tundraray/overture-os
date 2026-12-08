'use client';

import { useCallback } from 'react';
import { useRouter } from 'next/navigation';
import type { ChipRecord } from '@overture-os/contracts';
import { leaveThenGo } from '@/lib/shell/leave-guard';
import { useShellServices } from '@/lib/shell/shell-services';
import { focusShellTarget } from '@/lib/focus';
import {
  NEW_THREAD_TARGET,
  type SeedTarget,
  type TEST_RUN_ACTION,
} from '@/lib/shell/composer-seed';
import { threadPath } from '@/lib/shell-route';

/** A screen's own navigation that respects unsaved changes (KD-4): the shell's `leaveThenGo` bound to its `leaveGuard`. */
export function useLeaveThenGo(): (go: () => void) => void {
  const { leaveGuard } = useShellServices();
  return useCallback(
    (go: () => void) => leaveThenGo(leaveGuard, go),
    [leaveGuard],
  );
}

export type InChatSeed = {
  /** The record chip added to the composer's, shown until the message is sent or «✕». */
  record?: ChipRecord;
  /** The action chip instead of any record («+» of the composer). */
  action?: typeof TEST_RUN_ACTION;
  /** A template text the composer takes once ("Create in chat", "Refine in chat"). */
  text?: string;
};

/**
 * "Use in chat" and every other way into a conversation with a seed (design-web.md, KD-5): the chip
 * or template goes to `composerSeed` for the target — a conversation by id, a new one by default — then the
 * shell goes to that conversation and the focus to its message field. Nothing is sent: the run starts with
 * the user's message.
 */
export function useInChat(): (seed: InChatSeed, target?: SeedTarget) => void {
  const { composerSeed } = useShellServices();
  const router = useRouter();
  const leaveThenGo = useLeaveThenGo();
  return useCallback(
    (seed: InChatSeed, target: SeedTarget = NEW_THREAD_TARGET) =>
      leaveThenGo(() => {
        composerSeed.put(target, seed);
        router.push(target === NEW_THREAD_TARGET ? '/' : threadPath(target));
        focusShellTarget('composer');
      }),
    [composerSeed, router, leaveThenGo],
  );
}
