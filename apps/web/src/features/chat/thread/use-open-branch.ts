'use client';

import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';
import type { ForkRequest, ThreadSummary } from '@overture-os/contracts';
import { describeApiError } from '@/lib/api/api-request';
import { focusShellTarget } from '@/lib/focus';
import { forkRefusalText } from '@/features/library/library-errors';
import { logger } from '@/lib/logger';
import { threadPath } from '@/lib/shell-route';
import { useBesideTab } from '@/lib/shell/beside-tab';
import { useShellServices } from '@/lib/shell/shell-services';

/**
 * Forks a conversation (improvements KD-2): the branch, or null after a refusal, which is logged and shown as the
 * create-and-test MC-18 notice. Shared by the ways into a branch — its address and the beside conversation's tab.
 */
export function useForkThread(): (
  threadId: string,
  body?: ForkRequest,
) => Promise<ThreadSummary | null> {
  const tErrors = useTranslations('errors');
  const { apiClient } = useShellServices();
  return async (threadId, body) => {
    try {
      return await apiClient.forkThread(threadId, body);
    } catch (error) {
      // The numbers only: the edited text is the employee's message and stays out of the log.
      logger.warn('[web-shell] thread fork refused', {
        threadId,
        throughSeq: body?.throughSeq,
        editSeq: body?.edit?.seq,
        ...describeApiError(error),
      });
      toast.error(forkRefusalText(tErrors, error));
      return null;
    }
  };
}

/**
 * Forks a conversation and enters the branch (create-and-test Flow 3; improvements KD-2): the branch's address,
 * focus in its composer and the MC-18 announcement; inside the beside conversation's tab the branch takes that tab
 * instead and the conversation on screen stays (feed-widgets design-beside.md, KD-5). Resolves whether the branch
 * opened, so the caller keeps its own state on a refusal.
 */
export function useOpenBranch(): (
  threadId: string,
  body?: ForkRequest,
) => Promise<boolean> {
  const router = useRouter();
  const { announcer } = useShellServices();
  const tThread = useTranslations('shell.thread');
  const fork = useForkThread();
  const beside = useBesideTab();
  return async (threadId, body) => {
    const thread = await fork(threadId, body);
    if (thread === null) return false;
    if (beside === null) {
      router.push(threadPath(thread.id));
      focusShellTarget('composer');
    } else beside.open(thread.id);
    announcer.getState().announce('announce.forkOpened', {
      title: thread.title ?? tThread('untitled'),
    });
    return true;
  };
}
