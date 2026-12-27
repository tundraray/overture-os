'use client';

import type { FC } from 'react';
import { useAuiState, type AssistantState } from '@assistant-ui/react';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';
import { MessageLinkAction } from '@overture-os/ui';
import { useFeedSelector } from '@/features/chat/feed/feed-context';
import { feedSeqOf } from '@/features/chat/feed/to-feed';
import { toolFreeSeqOf } from '@/features/chat/thread/message.aui';
import { copyLink } from '@/lib/shell/copy-link';
import { useShellServices } from '@/lib/shell/shell-services';
import { messagePath } from '@overture-os/client';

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
  const seq = useAuiState(linkSeqOf);
  const threadId = useFeedSelector(
    (state) => (state.view?.kind === 'thread' ? state.view.threadId : null),
    null,
  );
  if (seq === null || threadId === null) return null;

  const copy = async (): Promise<boolean> => {
    if (!(await copyLink(messagePath(threadId, seq)))) {
      toast.error(t('copyFailed'));
      return false;
    }
    announcer.getState().announce('announce.linkCopied');
    return true;
  };
  return <MessageLinkAction copy={copy} />;
};
