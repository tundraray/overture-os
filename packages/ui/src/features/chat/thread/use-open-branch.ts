'use client';

import { toast } from 'sonner';
import { useTranslations } from 'use-intl';

import { describeApiError } from '@overture-os/client';
import {
  threadPath,
  type ForkRequest,
  type ThreadSummary,
} from '@overture-os/contracts';

import { useAppPlatform, useLogger } from '../../../app-platform';
import { focusShellTarget } from '../../../focus';
import { useBesideTab } from '../../../lib/shell/beside-tab';
import { useShellServices } from '../../../lib/shell/shell-services';
import { isMaterialClosed } from '../../../send-refusal';
import { useThreadTransferErrors } from '../../../thread-transfer-errors';

/**
 * Forks a conversation (improvements KD-2): the branch, or null after a refusal, which is logged and shown as the
 * notice, unless the caller shows a closed document or file of the edit itself. Shared by the ways into a branch — its address and the beside conversation's tab.
 */
export function useForkThread(): (
  threadId: string,
  body?: ForkRequest,
  onMaterialClosed?: () => void,
) => Promise<ThreadSummary | null> {
  const { forkFailure } = useThreadTransferErrors();
  const logger = useLogger();
  const { apiClient } = useShellServices();
  return async (threadId, body, onMaterialClosed) => {
    try {
      return await apiClient.forkThread(threadId, body);
    } catch (error) {
      // The numbers only: the edited text is the user's message and stays out of the log.
      logger.warn('[web-shell] thread fork refused', {
        threadId,
        throughSeq: body?.throughSeq,
        editSeq: body?.edit?.seq,
        ...describeApiError(error),
      });
      if (onMaterialClosed !== undefined && isMaterialClosed(error))
        onMaterialClosed();
      else toast.error(forkFailure(error));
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
  onMaterialClosed?: () => void,
) => Promise<boolean> {
  const { navigate, logger } = useAppPlatform();
  const { announcer } = useShellServices();
  const tThread = useTranslations('shell.thread');
  const fork = useForkThread();
  const beside = useBesideTab();
  return async (threadId, body, onMaterialClosed) => {
    const thread = await fork(threadId, body, onMaterialClosed);
    if (thread === null) return false;
    if (beside === null) {
      navigate(threadPath(thread.id));
      focusShellTarget('composer', logger);
    } else beside.open(thread.id);
    announcer.getState().announce('announce.forkOpened', {
      title: thread.title ?? tThread('untitled'),
    });
    return true;
  };
}
