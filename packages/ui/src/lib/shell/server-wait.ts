'use client';

import { useSyncExternalStore } from 'react';

import {
  cliOf,
  parseShellRoute,
  type FeedState,
  type FeedStore,
  type PanelTab,
} from '@overture-os/client';

import { noSubscription, useAppPath, useAppPlatform } from '../index';

import { useConversationFeed } from './main-view-state';
import type { ShellServices, ThreadFeeds } from './shell-services';

/** The computer leads the conversation, so it goes on without the server. */
const isLedHere = (state: FeedState | undefined): boolean =>
  cliOf(state?.view ?? null)?.here === true;

/** Whether the conversation in a tab of the panel goes on without the server. */
export function tabWorksOffline(
  feeds: ThreadFeeds,
  tab: PanelTab | null,
): boolean {
  switch (tab?.kind) {
    case 'beside':
      return isLedHere(feeds.known(tab.threadId)?.getState());
    case 'agent':
      return isLedHere(feeds.knownAgent(tab.agentId)?.getState());
    default:
      return false;
  }
}

/** Whether the conversation, or one in its panel, goes on without the server. */
export const worksOffline = (
  { feeds, panel }: Pick<ShellServices, 'feeds' | 'panel'>,
  threadId: string,
): boolean =>
  isLedHere(feeds.known(threadId)?.getState()) ||
  panel.tabsOf(threadId).some((tab) => tabWorksOffline(feeds, tab));

/**
 * What of the window waits for a lost server: nothing while `waits` is false; `covered` — the main area too, because it
 * shows no conversation this computer leads.
 */
export function useServerWait(): { waits: boolean; covered: boolean } {
  const { waitsForServer: waits = false } = useAppPlatform();
  const route = parseShellRoute(useAppPath());
  const feed: FeedStore | null = useConversationFeed();

  const ledHere = useSyncExternalStore(
    feed === null ? noSubscription : feed.subscribe,
    () => isLedHere(feed?.getState()),
    () => false,
  );

  return { waits, covered: waits && !(route.kind === 'chat' && ledHere) };
}
