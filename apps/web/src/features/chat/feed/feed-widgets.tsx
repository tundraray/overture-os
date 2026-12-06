'use client';

import type { ComponentType, FC } from 'react';
import type { DataMessagePartComponent } from '@assistant-ui/react';
import type { ConfirmationKind } from '@overture-os/contracts';
import type { WaitingCardProps } from '@/features/chat/cards/card-parts';
import type { OpenCard } from '@/features/chat/cards/compact-card';
import type { PanelTab } from '@/lib/shell/panel-store';
import { useFeedSelector, useOpenTab } from './feed-context';
import { viewSourceKeyOf } from './feed-store';
import { sourceOfKey, type FeedSource } from '@/lib/shell/feed-source';
import {
  FEED_PART,
  feedThreadIdOf,
  type FeedPartData,
  type FeedPartName,
} from './to-feed';

/** Where a card stands: its feed's source and the conversation the feed stands in. */
type CardFeed = { source: FeedSource; threadId: string | null };

/**
 * The shape of the feed widget registry (feed-widgets design-web.md, KD-1; code-system feed-widget.md). A part of the
 * feed is a light row, which expands in place and leaves the panel alone, or a content card: its compact view and the
 * tab «Открыть» opens. A decision kind names its card in the waiting stack. The shell fills the registry from the
 * areas that own the widgets (`ShellSlots.feedWidgets`); a part or a kind without its entry, or an entry without every
 * view of its class, fails the typecheck.
 */
export type FeedWidgets = {
  [K in FeedPartName]:
    | { class: 'row'; Row: FC<{ data: FeedPartData[K] }> }
    | {
        class: 'card';
        Compact: FC<{ data: FeedPartData[K]; onOpen: OpenCard }>;
        /** The tab of the part's item: its kind and params from the part, the card's name and the card's feed. */
        tab: (
          data: FeedPartData[K],
          name: string,
          feed: CardFeed,
        ) => PanelTab | null;
      };
} & { [K in ConfirmationKind]: { waiting: ComponentType<WaitingCardProps> } };

/** Any card entry: TypeScript does not pair a part's name with its entry inside a loop; the registry's type does. */
type AnyCardEntry = {
  class: 'card';
  Compact: FC<{ data: unknown; onOpen: OpenCard }>;
  tab: (data: unknown, name: string, feed: CardFeed) => PanelTab | null;
};

/** A content card's part: its compact view, with «Открыть» opening the tab its entry names. */
function cardPart(entry: AnyCardEntry): DataMessagePartComponent {
  const { Compact } = entry;
  return function CardPart({ data }: { data: unknown }) {
    const openTab = useOpenTab();
    const sourceKey = useFeedSelector(
      (state) => viewSourceKeyOf(state.view),
      null,
    );
    const threadId = useFeedSelector(
      (state) => feedThreadIdOf(state.view),
      null,
    );
    const feed: CardFeed | null =
      sourceKey === null ? null : { source: sourceOfKey(sourceKey), threadId };
    // A card without a tab (an inherited document) has no «Открыть»; the name is only known on the press.
    const opens = feed !== null && entry.tab(data, '', feed) !== null;
    return (
      <Compact
        data={data}
        onOpen={
          feed === null || openTab === null || !opens
            ? null
            : (button, name) => {
                const tab = entry.tab(data, name, feed);
                if (tab !== null) openTab(tab, button);
              }
        }
      />
    );
  };
}

/** The feed's `data-*` parts by name for assistant-ui, derived from the registry once by the shell (KD-1). */
export function feedPartComponents(widgets: FeedWidgets) {
  return {
    data: {
      by_name: Object.fromEntries(
        Object.values(FEED_PART).map((name) => {
          const entry = widgets[name];
          return [
            name,
            entry.class === 'row'
              ? (entry.Row as DataMessagePartComponent)
              : cardPart(entry as AnyCardEntry),
          ];
        }),
      ),
    },
  };
}
