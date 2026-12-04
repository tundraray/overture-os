'use client';

import { useState, type FC } from 'react';
import { useAuiState, type AssistantState } from '@assistant-ui/react';
import { StarIcon } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';
import { TooltipIconButton } from '@/components/tooltip-icon-button';
import { cn } from '@/lib/utils';
import { messageTextOf } from '@/features/shell/workspace/to-main-chat';
import { useFeed, useFeedSelector } from '@/features/chat/feed/feed-context';
import { feedSeqOf, isOwnTextMessage } from '@/features/chat/feed/to-feed';

/** The star's classes (my-prompts.md, «Строка»): an outline when off, a filled star in the text colour when on. */
export const STAR_ICON_CLASS = {
  off: 'text-subtle-foreground',
  on: 'fill-current text-foreground',
} as const;

const customOf = (s: AssistantState): Record<string, unknown> =>
  s.message.metadata.custom;

/**
 * The star in the action bar of the employee's own text message (composer-context PH-02, KD-6, Flow 5): the icon changes
 * at once, the feed saves it and re-reads the stars; a refusal turns the icon back and says so (MC-6).
 */
export const MessageStar: FC = () => {
  const t = useTranslations('chat.star');
  const feed = useFeed();
  const id = useAuiState((s) => s.message.id);
  const text = useAuiState(messageTextOf);
  const custom = useAuiState(customOf);
  const trackerTask = useFeedSelector(
    (state) => state.view?.kind === 'thread' && state.view.trackerTask !== null,
    false,
  );
  // The mark the employee set until the feed's own catches up; null — the feed's.
  const [pressed, setPressed] = useState<boolean | null>(null);
  const seq = feedSeqOf(id);
  if (
    feed === null ||
    seq === null ||
    !isOwnTextMessage({ text, custom }, trackerTask)
  )
    return null;

  const starred = pressed ?? custom['starred'] === true;
  const toggle = async (): Promise<void> => {
    setPressed(!starred);
    try {
      await feed.setStar(seq, !starred);
    } catch {
      // The feed logged the refusal; the icon returns and the notice names it.
      toast.error(t('failed'));
    }
    setPressed(null);
  };

  return (
    <TooltipIconButton
      tooltip={t(starred ? 'remove' : 'add')}
      aria-label={t('name')}
      aria-pressed={starred}
      onClick={() => void toggle()}
    >
      <StarIcon className={cn(STAR_ICON_CLASS[starred ? 'on' : 'off'])} />
    </TooltipIconButton>
  );
};
