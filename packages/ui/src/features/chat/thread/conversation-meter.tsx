'use client';

import type { FC } from 'react';

import type { SeedTarget } from '@overture-os/client';

import { ChatMeter } from '../../../conversation-meter';
import { Skeleton } from '../../../skeleton';
import { useFeedSelector } from '../feed/feed-context';
import { pickerPlace } from '../model-choice';

import { useIsUnstarted } from './use-is-unstarted';

/**
 * EL-04 (conversation-meter.md): the ring of the history's fill up to compaction and the conversation's cost, before
 * the model picker of a started conversation's field; hover and focus show the card, a press pins it. The numbers are
 * the `chat` fields of the view the feed store already reads again (KD-3). Nothing for a new conversation or an agent
 * page; the skeleton while the view is unread.
 */
export const ConversationMeter: FC<{ target: SeedTarget }> = ({ target }) => {
  const unstarted = useIsUnstarted(target);
  const place = useFeedSelector(pickerPlace, pickerPlace(null));
  const chat = useFeedSelector(
    (state) => (state.view?.kind === 'thread' ? state.view.chat : null),
    null,
  );
  if (unstarted || place === 'none') return null;
  if (chat === null) return <Skeleton className="h-4 w-14" />;
  return <ChatMeter chat={chat} />;
};
