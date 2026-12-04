'use client';

import { useEffect, useRef, useState, type FC } from 'react';
import { useAuiState } from '@assistant-ui/react';
import { CheckIcon, LinkIcon } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';
import { TooltipIconButton } from '@/components/tooltip-icon-button';
import { useFeedSelector } from '@/features/chat/feed/feed-context';
import { feedSeqOf } from '@/features/chat/feed/to-feed';
import { copyLink } from '@/features/shell/copy-link';
import { useShellServices } from '@/features/shell/shell-actions';
import { messagePath } from '@/lib/shell-route';

/** The check replaces the icon this long, as "Copy" does (UXRD HO-14). */
const COPIED_MS = 2000;

/**
 * "Link to message" after "Copy" in the action bar of a conversation's message with a history entry (HO-14): puts the
 * message address on the clipboard, shows a check for 2 s and announces MC-14 without a notice; a failure is a notice.
 */
export const MessageLinkButton: FC = () => {
  const t = useTranslations('shell.link');
  const { announcer } = useShellServices();
  const seq = useAuiState((s) => feedSeqOf(s.message.id));
  const threadId = useFeedSelector(
    (state) => (state.view?.kind === 'thread' ? state.view.threadId : null),
    null,
  );
  const [copied, setCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);

  useEffect(() => () => clearTimeout(timer.current), []);

  if (seq === null || threadId === null) return null;

  const copy = async (): Promise<void> => {
    if (!(await copyLink(messagePath(threadId, seq)))) {
      toast.error(t('copyFailed'));
      return;
    }
    clearTimeout(timer.current);
    setCopied(true);
    timer.current = setTimeout(() => setCopied(false), COPIED_MS);
    announcer.getState().announce('announce.linkCopied');
  };

  return (
    <TooltipIconButton tooltip={t('toMessage')} onClick={() => void copy()}>
      {copied ? (
        <CheckIcon className="animate-in zoom-in-50 fade-in duration-200 ease-out" />
      ) : (
        <LinkIcon className="animate-in zoom-in-75 fade-in duration-150" />
      )}
    </TooltipIconButton>
  );
};
