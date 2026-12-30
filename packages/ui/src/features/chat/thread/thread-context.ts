'use client';

import type { AssistantState } from '@assistant-ui/react';
import {
  createContext,
  useContext,
  type ComponentType,
  type ReactNode,
} from 'react';

import type { ConversationTraining } from '@overture-os/contracts';

import { useCliClosed } from '../cli/cli-closed';
import { useFeedSelector } from '../feed/feed-context';

/**
 * Optional component overrides for the thread. `Welcome` replaces the empty thread's section.
 * `EmptyPage`, when set, is the page of an empty thread in place of `Welcome` and the suggestions, over the docked field.
 * `DeletedNotice`, when set, marks the thread as deleted elsewhere (E-8): it
 * renders after the feed in place of the tray and the composer.
 * `FeedHeader` renders above the first message of the feed (a sub-agent's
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
 * `SelectionAction` adds the screen's own button to the selection actions of the feed — after "Quote in message" in the
 * conversation ("Ask aside", composer-context SQ-01), before it in the beside one ("To main chat"); it reads the fragment
 * with `useSelectedFragment`. With it, the feed's answers "Ask aside" can cut a branch after carry their `seq`.
 */
export type ThreadComponents = {
  UserActions?: ComponentType | undefined;
  UserTrailingActions?: ComponentType | undefined;
  AssistantActions?: ComponentType | undefined;
  MessageLink?: ComponentType | undefined;
  ArchivedNotice?: ComponentType | undefined;
  UserMessageBody?: ComponentType<{ children: ReactNode }> | undefined;
  SelectionAction?: ComponentType | undefined;
  Welcome?: ComponentType | undefined;
  EmptyPage?: ComponentType | undefined;
  DeletedNotice?: ComponentType | undefined;
  FeedHeader?: ComponentType | undefined;
  TaskBrief?: ComponentType | undefined;
  Feed?: ComponentType | undefined;
};
export const EMPTY_COMPONENTS: ThreadComponents = {};

export const ThreadComponentsContext =
  createContext<ThreadComponents>(EMPTY_COMPONENTS);

/** The training the feed's agent belongs to; null for a chat that carries the test run it started: it stays an ordinary one. */
export const useThreadTraining = (): ConversationTraining =>
  useFeedSelector((state) => {
    const own = state.view?.training ?? null;
    return own !== null && !own.isRoot && own.run !== null ? null : own;
  }, null);

/** A training's own conversation: its trainer talks with the user. A test run's trainer does not: the user answers its cards. */
export const isTrainerConversation = (
  training: NonNullable<ConversationTraining>,
): boolean => training.isRoot && !training.testRun;

/**
 * The feed takes the user's messages: not a deleted conversation, not a CLI's away from its computer and, in a training,
 * only its open trainer's.
 */
export function useTakesMessages(): boolean {
  const { DeletedNotice } = useContext(ThreadComponentsContext);
  const training = useThreadTraining();
  const cliClosed = useCliClosed();
  return (
    !DeletedNotice &&
    cliClosed === null &&
    (training === null ||
      (isTrainerConversation(training) && training.closedReason === null))
  );
}

/** `FeedMessageMeta.kind` of a feed message (`to-feed.ts` of `@overture-os/client`); undefined for any other runtime. */
export const feedKindOf = (s: AssistantState): unknown =>
  s.message.metadata.custom['kind'];
