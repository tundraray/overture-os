'use client';

import { useState, type ReactNode } from 'react';
import {
  type AnswerToolCall,
  type TestRunSummary,
} from '@overture-os/contracts';
import { useInChat } from '@/features/library/use-in-chat';
import { useShellServices } from '@/lib/shell/shell-services';
import { useResource } from '@/hooks/use-resource';
import { describeApiError } from '@/lib/api/api-request';
import { useFeedSelector } from '@/features/chat/feed/feed-context';
import { readEntry } from '@/features/chat/feed/read-entry';
import type { ThreadsApiClient } from '@/features/chat/threads-api-client';
import type { Resource } from '@/hooks/use-resource';
import { libraryApi } from '@/features/library/library-api';
import { logger } from '@/lib/logger';
import { NEW_THREAD_TARGET } from '@/lib/shell/composer-seed';

/**
 * Flow 2 "Take this agent" (the offer card and the line instead of the field): the take route, then the agent's
 * chip in the field of the conversation it returns — a new chat without one. Rejects with the refusal, logged here.
 */
export function useTakeAgent(): () => Promise<void> {
  const inChat = useInChat();
  const testRunId = useFeedSelector(
    (state) => state.view?.training?.trainingId ?? null,
    null,
  );
  return async () => {
    if (testRunId === null) return;
    try {
      const { threadId, record } = await libraryApi.takeTestRun(testRunId);
      inChat({ record }, threadId ?? NEW_THREAD_TARGET);
    } catch (error) {
      logger.warn('chat: test run take refused', {
        testRunId,
        failure: describeApiError(error),
      });
      throw error;
    }
  };
}

/**
 * A button of the trainer's cards: its pressed state, and the card's error line when the action fails — the
 * refusal's own text, or decision-card part 9. The outcome comes with the re-read, never from the button (KD-3).
 */
export function useCardAction<Which extends string>() {
  const [pressed, setPressed] = useState<Which | null>(null);
  const [failure, setFailure] = useState<ReactNode>(null);
  const run = async (
    which: Which,
    action: () => Promise<void>,
    failureText: (error: unknown) => ReactNode,
  ): Promise<void> => {
    if (pressed !== null) return;
    setPressed(which);
    setFailure(null);
    try {
      await action();
    } catch (error) {
      setFailure(failureText(error));
    } finally {
      setPressed(null);
    }
  };
  return { pressed, failure, run };
}

/** The buttons of a trainer's card: a full-width column below 480 px (decision-card.md, Sizes). */
export const TRAINER_ACTIONS_CLASS =
  'flex flex-wrap items-center gap-2 max-[30rem]:flex-col max-[30rem]:items-stretch';
export const HINT_CLASS = 'text-muted-foreground text-xs leading-4 font-medium';

/** A card's button sends an ordinary message; its refusal stays on the card (plan Notes 3.6). */
export const QUIET = { quiet: true };

/** A trainer's card in a tab: the answer's `seq` and the call (feed-widgets «Вид вкладки»). */
export type TrainerCardKey = { seq: number; callId: string };

type ReadCall = { call: AnswerToolCall; createdAt: string };

/** The trainer's call in its answer of the conversation; null when no such call stands there. */
async function readCall(
  api: ThreadsApiClient,
  { threadId, seq, callId }: TrainerCardKey & { threadId: string },
): Promise<ReadCall | null> {
  const read = await readEntry(api, {
    source: { kind: 'thread', threadId },
    seq,
  });
  if (read?.entry.kind !== 'model_answer') return null;
  const call = read.entry.content.toolCalls.find((c) => c.callId === callId);
  return call === undefined ? null : { call, createdAt: read.entry.createdAt };
}

export function useTrainerCall(
  threadId: string | null,
  key: TrainerCardKey,
): Resource<ReadCall | null> {
  const { apiClient } = useShellServices();
  return useResource(
    () =>
      threadId === null
        ? Promise.resolve(null)
        : readCall(apiClient, { threadId, ...key }),
    `${threadId ?? ''}|${key.seq}|${key.callId}`,
    'chat',
  );
}

/** The test run's summary of the conversation on screen: the cards' states, live with the feed. */
export const useRun = (): TestRunSummary | null =>
  useFeedSelector(
    (state) =>
      state.view?.kind === 'thread' ? (state.view.training?.run ?? null) : null,
    null,
  );

/** A read call joined with the run's live state; null — the item is gone. */
export function joined<T>(
  read: Resource<ReadCall | null>,
  join: (call: ReadCall) => T | null,
): Resource<T | null> {
  return {
    ...read,
    data:
      read.data === undefined
        ? undefined
        : read.data === null
          ? null
          : join(read.data),
  };
}
