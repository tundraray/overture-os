'use client';

import type { AssistantState } from '@assistant-ui/react';
import type { FC } from 'react';

import { useFeed } from '../feed/feed-context';

import { thinkingOf, useThought, useThoughtAnnouncements } from './use-thought';

const feedThinking = (s: AssistantState) =>
  s.thread.messages.flatMap(thinkingOf);

/**
 * Tells a screen reader what the feed's agent thinks about. One per feed, outside its messages: the time between two
 * announcements runs on through calls, turns and messages mounted again.
 */
export const ThoughtAnnouncer: FC = () => {
  const feed = useFeed();
  const thought = useThought(feedThinking);
  useThoughtAnnouncements(feed?.announcer ?? null, thought);
  return null;
};
