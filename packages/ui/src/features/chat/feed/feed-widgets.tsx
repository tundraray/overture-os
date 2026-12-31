'use client';

import {
  getMcpAppFromToolPart,
  type DataMessagePartComponent,
  type ToolCallMessagePartComponent,
  type ToolCallMessagePartProps,
  type Toolkit,
} from '@assistant-ui/react';
import type { FC } from 'react';

import {
  FEED_PART,
  feedThreadIdOf,
  sourceOfKey,
  viewSourceKeyOf,
  type FeedView,
  type PanelTab,
  type ToolCallOf,
} from '@overture-os/client';

import { outcomeOf } from '../../../lib';
import type { CardFeed, FeedWidgets, OpenCard } from '../../../lib/shell';
import { ToolFallback } from '../thread/tool-fallback.aui';

import { useFeedSelector, useOpenTab } from './feed-context';

/** Any card entry: TypeScript does not pair a name with its entry inside a loop; the registry's type does. */
type AnyCardEntry = {
  class: 'card';
  Compact: FC<{ data: unknown; onOpen: OpenCard }>;
  tab: (data: unknown, name: string, feed: CardFeed) => PanelTab | null;
};

/** Any tool record, as `AnyCardEntry` is any card. */
type AnyToolEntry = {
  dataOf: (call: ToolCallOf, feedKind: FeedView['kind'] | null) => unknown;
} & (
  | {
      class: 'row';
      Row: FC<{ data: unknown; call: ToolCallMessagePartProps }>;
    }
  | {
      class: 'answer';
      Answer: FC<{ data: unknown; call: ToolCallMessagePartProps }>;
    }
  | AnyCardEntry
);

/** A content card: its compact view, with «Открыть» opening the tab its entry names. */
function CardView({ entry, data }: { entry: AnyCardEntry; data: unknown }) {
  const { Compact } = entry;

  const sourceKey = useFeedSelector(
    (state) => viewSourceKeyOf(state.view),
    null,
  );

  const threadId = useFeedSelector((state) => feedThreadIdOf(state.view), null);

  const feed: CardFeed | null =
    sourceKey === null ? null : { source: sourceOfKey(sourceKey), threadId };

  // A card without a tab (an inherited document) has no «Открыть»; the name is only known on the press.
  const openTab = useOpenTab(
    feed === null ? null : (entry.tab(data, '', feed)?.kind ?? null),
  );

  return (
    <Compact
      data={data}
      onOpen={
        feed === null || openTab === null
          ? null
          : (button, name) => {
              const tab = entry.tab(data, name, feed);
              if (tab !== null) openTab(tab, button);
            }
      }
    />
  );
}

/** The feed's `data-*` parts by name for assistant-ui, derived from the registry once by the shell. */
export function feedPartComponents(widgets: FeedWidgets) {
  return {
    data: {
      by_name: Object.fromEntries(
        Object.values(FEED_PART).map((name) => {
          const entry = widgets[name];
          if (entry.class === 'row') {
            return [name, entry.Row as DataMessagePartComponent];
          }

          const card = entry as AnyCardEntry;
          return [
            name,
            function CardPart({ data }: { data: unknown }) {
              return <CardView entry={card} data={data} />;
            },
          ];
        }),
      ),
    },
  };
}

/**
 * The data a tool record draws its call with. One its rule reads no data from (a refusal, an unparsed result), and a
 * card
 * or an answer whose call waits on a decision, has none: the general call row draws it.
 */
function viewDataOf(
  entry: AnyToolEntry,
  call: ToolCallOf,
  feedKind: FeedView['kind'] | null,
): unknown {
  return entry.class !== 'row' && outcomeOf(call) === 'awaiting_confirmation'
    ? null
    : entry.dataOf(call, feedKind);
}

/** The record of a tool; the model may call any name, so one every object has (`constructor`) finds none. */
const recordOf = (
  tools: FeedWidgets['tools'],
  toolName: string,
): AnyToolEntry | undefined =>
  Object.hasOwn(tools, toolName)
    ? (tools as Partial<Record<string, AnyToolEntry>>)[toolName]
    : undefined;

/**
 * Whether a call stands on its own place in the answer and breaks the chain of thought: a card or an answer its record
 * draws, or the MCP App frame of a call without a record. A row and the general call row — a refused
 * or waiting card call among them — stand in the chain.
 */
export function standsAlone(
  tools: FeedWidgets['tools'],
  call: ToolCallOf,
  feedKind: FeedView['kind'] | null,
): boolean {
  const entry = recordOf(tools, call.toolName);
  if (entry === undefined) return getMcpAppFromToolPart(call) !== undefined;

  return entry.class !== 'row' && viewDataOf(entry, call, feedKind) !== null;
}

/** A tool record's view of a call; a call without the record's data is the general call row. */
function toolView(entry: AnyToolEntry): ToolCallMessagePartComponent {
  return function ToolView(call) {
    const feedKind = useFeedSelector((state) => state.view?.kind ?? null, null);
    const data = viewDataOf(entry, call, feedKind);
    if (data === null) return <ToolFallback {...call} />;

    switch (entry.class) {
      case 'row':
        return <entry.Row data={data} call={call} />;
      case 'answer':
        return <entry.Answer data={data} call={call} />;
      case 'card':
        return <CardView entry={entry} data={data} />;
    }
  };
}

/**
 * The registry's tool records as the library's `Toolkit`, derived once by the shell: each record renders its
 * calls by name. Where a call stands — in the chain of thought or on its own — follows what it draws (`standsAlone`).
 */
export function feedToolkit(widgets: FeedWidgets): Toolkit {
  return Object.fromEntries(
    Object.keys(widgets.tools).flatMap((name) => {
      const entry = recordOf(widgets.tools, name);
      return entry === undefined
        ? []
        : [[name, { type: 'backend', render: toolView(entry) }]];
    }),
  );
}
