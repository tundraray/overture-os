'use client';

import { useAuiState, type AssistantState } from '@assistant-ui/react';
import { useState, type FC } from 'react';
import { toast } from 'sonner';
import { useTranslations } from 'use-intl';

import { feedSeqOf, isOwnTextMessage } from '@overture-os/client';

import { StarAction } from '../../../message-actions';
import { useFeed, useFeedSelector } from '../feed/feed-context';

import { messageTextOf } from './to-main-chat';

const customOf = (s: AssistantState): Record<string, unknown> =>
  s.message.metadata.custom;

/**
 * The star in the action bar of the user's own text message (composer-context PH-02, KD-6, Flow 5): the icon changes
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
  // The mark the user set until the feed's own catches up; null — the feed's.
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

  return <StarAction starred={starred} toggle={() => void toggle()} />;
};
