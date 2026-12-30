'use client';

import { useAuiState, type AssistantState } from '@assistant-ui/react';
import type { FC } from 'react';
import { toast } from 'sonner';
import { useTranslations } from 'use-intl';

import { feedSeqOf, messagePath } from '@overture-os/client';

import { useLogger } from '../../../app-platform';
import { copyLink } from '../../../lib/shell/copy-link';
import { useShellServices } from '../../../lib/shell/shell-services';
import { MessageLinkAction } from '../../../message-actions';
import { useFeedSelector } from '../feed/feed-context';

import { toolFreeSeqOf } from './message.aui';

/**
 * The entry a message's link names: the user's message by its own `seq`, a turn by its final answer without tool calls
 * (chat-aui-model DC-5); null — no link.
 */
const linkSeqOf = (s: AssistantState): number | null =>
  s.message.role === 'assistant' ? toolFreeSeqOf(s) : feedSeqOf(s.message.id);

/**
 * "Link to message" after "Copy" in the action bar of a conversation's message with a history entry (HO-14): puts the
 * message address on the clipboard, shows a check for 2 s and announces MC-14 without a notice; a failure is a notice.
 */
export const MessageLinkButton: FC = () => {
  const t = useTranslations('shell.link');
  const { announcer } = useShellServices();
  const logger = useLogger();
  const seq = useAuiState(linkSeqOf);
  const threadId = useFeedSelector(
    (state) => (state.view?.kind === 'thread' ? state.view.threadId : null),
    null,
  );
  if (seq === null || threadId === null) return null;

  const copy = async (): Promise<boolean> => {
    if (!(await copyLink(messagePath(threadId, seq), logger))) {
      toast.error(t('copyFailed'));
      return false;
    }
    announcer.getState().announce('announce.linkCopied');
    return true;
  };
  return <MessageLinkAction copy={copy} />;
};
