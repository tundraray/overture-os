'use client';

import type { ComponentType, FC } from 'react';
import { getMcpAppFromToolPart } from '@assistant-ui/react';
import type {
  DataMessagePartComponent,
  GenerativeUISpec,
  ToolCallMessagePartComponent,
  ToolCallMessagePartProps,
  Toolkit,
} from '@assistant-ui/react';
import type {
  ASK_USER_TOOL,
  CREATE_APP_TOOL,
  EDIT_APP_TOOL,
  MANAGE_SCHEDULE_TOOL,
  MANAGE_TASK_TOOL,
  NOTEPAD_CREATE_TOOL,
  PRESENT_TOOL,
  START_AGENT_TOOL,
  START_DEEP_AGENT_TOOL,
  START_TRAINER_TOOL,
  TASK_LIST_TOOLS,
  TASK_TOOL,
  CliCall,
  CliTool,
  ConfirmationKind,
  Form,
  ProcedureCallView,
} from '@overture-os/contracts';
import {
  type PanelTab,
  type AppBuildData,
  type DocumentPartData,
  type LaunchData,
  type NewDocumentData,
  type PlanCardData,
  type PROCEDURE_TOOL,
  type ScheduleCardData,
  type TaskCardData,
  sourceOfKey,
  type FeedSource,
  viewSourceKeyOf,
  FEED_PART,
  feedThreadIdOf,
  type FeedPartData,
  type FeedPartName,
  type FeedView,
  type ToolCallOf,
} from '@overture-os/client';
import type { WaitingCardProps } from '../../../card-parts';
import type { OpenCard } from '../cards/compact-card';
import { ToolFallback } from '../thread/tool-fallback.aui';
import { outcomeOf } from '../../../tool-outcome';
import { useFeedSelector, useOpenTab } from './feed-context';

/** The four tools that start agents: their calls are items of the step's subagent block (chat-aui-model KD-3). */
type LaunchTool =
  | typeof START_AGENT_TOOL
  | typeof START_DEEP_AGENT_TOOL
  | typeof START_TRAINER_TOOL
  | typeof TASK_TOOL;

/** What the view of each tool that has a record in the registry reads from its call (feed-widgets KD-1). */
type FeedToolData = {
  [ASK_USER_TOOL]: Form;
  [CREATE_APP_TOOL]: AppBuildData;
  [EDIT_APP_TOOL]: AppBuildData;
  [MANAGE_SCHEDULE_TOOL]: ScheduleCardData;
  [MANAGE_TASK_TOOL]: TaskCardData;
  [NOTEPAD_CREATE_TOOL]: DocumentPartData | NewDocumentData;
  [PRESENT_TOOL]: GenerativeUISpec;
  [PROCEDURE_TOOL]: ProcedureCallView;
} & { [K in (typeof TASK_LIST_TOOLS)[number]]: PlanCardData } & {
  [K in LaunchTool]: LaunchData;
} & {
  [K in CliTool]: CliCall;
};

/** Where a card stands: its feed's source and the conversation the feed stands in. */
type CardFeed = { source: FeedSource; threadId: string | null };

/**
 * The shape of the feed widget registry (feed-widgets design-web.md, KD-1; code-system feed-widget.md). A part of the
 * feed is a light row, which expands in place and leaves the panel alone, or a content card: its compact view and the
 * tab «Открыть» opens. A decision kind names its card in the waiting stack. A tool may have a record by the exact name
 * its call carries: a row, a card or `answer` (the whole view in the call's place), with the rule that reads its data
 * from the call; a call without a record, or one its rule reads nothing from, is the general call row. The shell fills
 * the registry from the areas that own the widgets (`ShellSlots.feedWidgets`); a part or a kind without its entry, or an
 * entry without every view of its class, fails the typecheck.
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
} & {
  [K in ConfirmationKind]: { waiting: ComponentType<WaitingCardProps> };
} & {
  tools: {
    [K in keyof FeedToolData]?: {
      /** The view's data from the call and the kind of its feed; null hands the call to the general call row. */
      dataOf: (
        call: ToolCallOf,
        feedKind: FeedView['kind'] | null,
      ) => FeedToolData[K] | null;
    } & (
      | {
          class: 'row';
          Row: FC<{ data: FeedToolData[K]; call: ToolCallMessagePartProps }>;
        }
      | {
          class: 'answer';
          Answer: FC<{ data: FeedToolData[K]; call: ToolCallMessagePartProps }>;
        }
      | {
          class: 'card';
          Compact: FC<{ data: FeedToolData[K]; onOpen: OpenCard }>;
          tab: (
            data: FeedToolData[K],
            name: string,
            feed: CardFeed,
          ) => PanelTab | null;
        }
    );
  };
};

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

/** The feed's `data-*` parts by name for assistant-ui, derived from the registry once by the shell (KD-1). */
export function feedPartComponents(widgets: FeedWidgets) {
  return {
    data: {
      by_name: Object.fromEntries(
        Object.values(FEED_PART).map((name) => {
          const entry = widgets[name];
          if (entry.class === 'row')
            return [name, entry.Row as DataMessagePartComponent];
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
 * The data a tool record draws its call with. One its rule reads no data from (a refusal, an unparsed result), and a card
 * or an answer whose call waits on a decision, has none: the general call row draws it (feed-widgets KD-1, KD-8).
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
 * draws, or the MCP App frame of a call without a record (chat-forms KD-5). A row and the general call row — a refused
 * or waiting card call among them — stand in the chain (KD-1).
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
 * The registry's tool records as the library's `Toolkit`, derived once by the shell (KD-1): each record renders its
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
