import type {
  GenerativeUISpec,
  ToolCallMessagePartProps,
} from '@assistant-ui/react';
import type { ComponentType, FC } from 'react';

import type {
  AppBuildData,
  DocumentPartData,
  FeedPartData,
  FeedPartName,
  FeedSource,
  FeedView,
  LaunchData,
  NewDocumentData,
  PanelTab,
  PlanCardData,
  PROCEDURE_TOOL,
  TaskCardData,
  ToolCallOf,
} from '@overture-os/client';
import type {
  ASK_USER_TOOL,
  CliCallBody,
  CliTool,
  ConfirmationKind,
  CREATE_APP_TOOL,
  EDIT_APP_TOOL,
  Form,
  MANAGE_TASK_TOOL,
  NOTEPAD_CREATE_TOOL,
  PRESENT_TOOL,
  ProcedureCallView,
  START_AGENT_TOOL,
  START_DEEP_AGENT_TOOL,
  START_TRAINER_TOOL,
  TASK_LIST_TOOLS,
  TASK_TOOL,
} from '@overture-os/contracts';

import type { WaitingCardProps } from '../../elements';

/** «Открыть» of a compact card: gets the button and the name the card shows, which the tab keeps for its pill. */
export type OpenCard = ((button: HTMLElement, name: string) => void) | null;

/** The four tools that start agents: their calls are items of the step's subagent block. */
type LaunchTool =
  | typeof START_AGENT_TOOL
  | typeof START_DEEP_AGENT_TOOL
  | typeof START_TRAINER_TOOL
  | typeof TASK_TOOL;

/** What the view of each tool that has a record in the registry reads from its call. */
type FeedToolData = {
  [ASK_USER_TOOL]: Form;
  [CREATE_APP_TOOL]: AppBuildData;
  [EDIT_APP_TOOL]: AppBuildData;
  [MANAGE_TASK_TOOL]: TaskCardData;
  [NOTEPAD_CREATE_TOOL]: DocumentPartData | NewDocumentData;
  [PRESENT_TOOL]: GenerativeUISpec;
  [PROCEDURE_TOOL]: ProcedureCallView;
} & { [K in (typeof TASK_LIST_TOOLS)[number]]: PlanCardData } & {
  [K in LaunchTool]: LaunchData;
} & {
  [K in CliTool]: CliCallBody;
};

/** Where a card stands: its feed's source and the conversation the feed stands in. */
export type CardFeed = { source: FeedSource; threadId: string | null };

/**
 * The shape of the feed widget registry. A part of the feed is a light row, which expands in place and leaves the
 * panel alone, or a content card: its compact view and the tab «Открыть» opens. A decision kind names its card in the
 * waiting stack. A tool may have a record by the exact name its call carries: a row, a card or `answer` (the whole
 * view in the call's place), with the rule that reads its data from the call; a call without a record, or one its
 * rule reads nothing from, is the general call row. The shell fills the registry from the areas that own the widgets
 * (`ShellSlots.feedWidgets`); a part or a kind without its entry, or an entry without every view of its class, fails
 * the typecheck.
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
