'use client';

import { threadPath } from '@overture-os/contracts';
import { useCallback } from 'react';
import type { ChipRecord, RecordSummary } from '@overture-os/contracts';
import {
  cliExecutorOfRecord,
  NEW_THREAD_TARGET,
  type CliChip,
  type SeedTarget,
  type TEST_RUN_ACTION,
} from '@overture-os/client';
import { leaveThenGo } from '../../documents/leave-guard';
import { useAppPlatform } from '../../app-platform';
import type { CliUnavailable } from '../../composer-records';
import { useCliUnavailable } from '../../cli-readiness';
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
  /** The CLI a new chat starts with, instead of any other chip. */
  cli?: CliChip;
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

/**
 * "Use in chat" of a record: `use` goes to a new chat with it, `unavailable` tells why the CLI the record runs on cannot
 * start here.
 */
export function useRecordInChat(
  record: Pick<RecordSummary, 'id' | 'kind' | 'builtinKey' | 'plugin'>,
  name: string,
): { use: () => void; unavailable: CliUnavailable | null } {
  const inChat = useInChat();
  const cliUnavailable = useCliUnavailable();
  const executor = cliExecutorOfRecord(record);
  return executor === null
    ? {
        use: () =>
          inChat({ record: { id: record.id, kind: record.kind, name } }),
        unavailable: null,
      }
    : {
        use: () => inChat({ cli: { cli: executor, id: record.id, name } }),
        unavailable: cliUnavailable(executor),
      };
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
