'use client';

import { threadPath } from '@overture-os/contracts';
import { useCallback } from 'react';
import type { ChipRecord } from '@overture-os/contracts';
import {
  NEW_THREAD_TARGET,
  type SeedTarget,
  type TEST_RUN_ACTION,
} from '@overture-os/client';
import { leaveThenGo } from '../../documents/leave-guard';
import { useAppPlatform } from '../../app-platform';
import { focusShellTarget } from '../../focus';
import { useShellServices } from '../../lib/shell/shell-services';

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
 * Goes to a conversation, asking about unsaved changes first: `put` leaves in `composerSeed` what its field takes, then
 * the shell opens it with the focus in the message field.
 */
function useGoToField(): (target: SeedTarget, put: () => void) => void {
  const { navigate, logger } = useAppPlatform();
  const leaveThenGo = useLeaveThenGo();
  return useCallback(
    (target: SeedTarget, put: () => void) =>
      leaveThenGo(() => {
        put();
        navigate(target === NEW_THREAD_TARGET ? '/' : threadPath(target));
        focusShellTarget('composer', logger);
      }),
    [navigate, logger, leaveThenGo],
  );
}

/**
 * "Use in chat" and every other way into a conversation with a seed: the chip or template goes to `composerSeed` for
 * the target — a conversation by id, a new one by default. Nothing is sent: the run starts with the user's message.
 */
export function useInChat(): (seed: InChatSeed, target?: SeedTarget) => void {
  const { composerSeed } = useShellServices();
  const goToField = useGoToField();
  return useCallback(
    (seed: InChatSeed, target: SeedTarget = NEW_THREAD_TARGET) =>
      goToField(target, () => composerSeed.put(target, seed)),
    [composerSeed, goToField],
  );
}

/** Puts a text after the draft of a new conversation's field and goes there; nothing is sent. */
export function useAppendInNewChat(): (text: string) => void {
  const { composerSeed } = useShellServices();
  const goToField = useGoToField();
  return useCallback(
    (text: string) =>
      goToField(NEW_THREAD_TARGET, () =>
        composerSeed.append(NEW_THREAD_TARGET, text),
      ),
    [composerSeed, goToField],
  );
}
