'use client';

import type { FC } from 'react';
import { useAuiState, type AssistantState } from '@assistant-ui/react';
import { BranchAction } from '@overture-os/ui';
import { useFeedSelector } from '@/features/chat/feed/feed-context';
import {
  canFork,
  feedSeqOf,
  selectThreadId,
} from '@/features/chat/feed/to-feed';
import { toolFreeSeqOf } from '@/features/chat/thread/message.aui';
import { useOpenBranch } from '@/features/chat/thread/use-open-branch';

/** The history number of the user's message; null for an answer. */
const userSeqOf = (s: AssistantState): number | null =>
  s.message.role === 'user' ? feedSeqOf(s.message.id) : null;

/**
 * "Branch from here": forks the conversation through the message `seq` and enters the branch as a main conversation,
 * with the fork's focus, announcement and refusal notice (useOpenBranch). Shown only while the conversation can be
 * forked.
 */
const BranchFromHere: FC<{ seq: number | null }> = ({ seq }) => {
  const threadId = useFeedSelector((state) => selectThreadId(state.view), null);
  const forkable = useFeedSelector((state) => canFork(state.view), false);
  const openBranch = useOpenBranch();

  if (seq === null || threadId === null || !forkable) return null;

  return (
    <BranchAction
      branch={async () => {
        await openBranch(threadId, { throughSeq: seq });
      }}
    />
  );
};

/** On an answer without tool calls, the boundary a fork takes after an answer (improvements KD-3). */
export const BranchFromAnswerButton: FC = () => (
  <BranchFromHere seq={useAuiState(toolFreeSeqOf)} />
);

/** On the user's own message. */
export const BranchFromMessageButton: FC = () => (
  <BranchFromHere seq={useAuiState(userSeqOf)} />
);
