import type {
  AssistantState,
  ToolCallMessagePartComponent,
} from '@assistant-ui/react';
import {
  createContext,
  type ComponentType,
  type PropsWithChildren,
  type ReactNode,
} from 'react';
import type { SelectionAction } from './selection-actions';
import type { ThreadGroupPart } from './message-groups';

/**
 * Optional component overrides for the thread. `AssistantMessage` and
 * `Welcome` replace whole sections; the remaining slots override how the
 * assistant message renders tool calls and part groups. Tool UIs registered
 * by name (toolkit `render`, `useAssistantDataUI`) take precedence over
 * `ToolFallback`. When `TaskGroup` is set, tool calls that carry a nested
 * conversation and have no registered UI render through it instead of the
 * tool group; without it they render like any other tool call.
 * `DeletedNotice`, when set, marks the thread as deleted elsewhere (E-8): it
 * renders after the feed in place of the tray and the composer.
 * `FeedHeader` renders above the first message of the feed (the agent page's
 * meta line and inherited history). `TaskBrief`, when set, replaces the task's
 * text with the deep agent brief under the caption "Brief" (AV-03, deep-agents MC-22).
 * `Feed`, when set, takes the place of the whole feed — header, earlier entries
 * and messages — while the tray and the composer stay (a deep agent's tab
 * "Tasks", deep-agents DA-04).
 * `UserActions` adds buttons before "Copy" in the action bar of a user message, `UserTrailingActions` after it (the
 * conversation's star, composer-context KD-6), `AssistantActions` — after it
 * in the action bar of an answer; `MessageLink` goes right after "Copy" in both action bars ("Link to message",
 * history-organisation HO-14); `ArchivedNotice` stands above the area over the composer (the row «Archived», HO-08); `UserMessageBody` wraps a user message's bubble and its action bar and may put something in
 * their place (the conversation's "Edit", improvements IM-13). Without them a message has only "Copy".
 * `SelectionAction` adds a button after "Quote in message" to the selection actions of the conversation's feed
 * ("Ask aside", composer-context SQ-01); with it, the feed's answers "Ask aside" can cut a branch after carry their `seq`.
 */
export type ThreadComponents = {
  UserActions?: ComponentType | undefined;
  UserTrailingActions?: ComponentType | undefined;
  AssistantActions?: ComponentType | undefined;
  MessageLink?: ComponentType | undefined;
  ArchivedNotice?: ComponentType | undefined;
  UserMessageBody?: ComponentType<{ children: ReactNode }> | undefined;
  SelectionAction?: SelectionAction | undefined;
  AssistantMessage?: ComponentType | undefined;
  Welcome?: ComponentType | undefined;
  ToolFallback?: ToolCallMessagePartComponent | undefined;
  ToolGroup?:
    ComponentType<PropsWithChildren<{ group: ThreadGroupPart }>> | undefined;
  ReasoningGroup?:
    ComponentType<PropsWithChildren<{ group: ThreadGroupPart }>> | undefined;
  TaskGroup?: ComponentType<{ group: ThreadGroupPart }> | undefined;
  DeletedNotice?: ComponentType | undefined;
  FeedHeader?: ComponentType | undefined;
  TaskBrief?: ComponentType | undefined;
  Feed?: ComponentType | undefined;
};
export const EMPTY_COMPONENTS: ThreadComponents = {};

export const ThreadComponentsContext =
  createContext<ThreadComponents>(EMPTY_COMPONENTS);
/** The task message is left out of the feed (a deep agent's nested feed). */
export const TaskHiddenContext = createContext(false);
/** `FeedMessageMeta.kind` of a feed message (features/chat/feed/to-feed.ts); undefined for any other runtime. */
export const feedKindOf = (s: AssistantState): unknown =>
  s.message.metadata.custom['kind'];
