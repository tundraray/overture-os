import {
  MessageNotSentError,
  useAui,
  useAuiState,
  useExternalStoreRuntime,
  type AppendMessage,
  type AssistantRuntime,
  type ThreadMessageLike,
} from '@assistant-ui/react';
// The thread hook runs inside assistant-ui's tap resources, where every thread of the list shares one
// React component: plain React hooks there would change that component's hook count as threads come
// and go. The shim runs them as tap hooks inside a resource and as React hooks in a component.
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from '@assistant-ui/tap/react-shim';

import {
  LibraryErrorCode,
  type ChipRecord,
  type ModelChoice,
} from '@overture-os/contracts';

import { logger } from '@/lib/logger';
import {
  NEW_THREAD_TARGET,
  type ComposerSeed,
  type SeedTarget,
} from '@/features/chat/composer-seed';
import type { ShellServices } from '@/features/shell/shell-services';
import { describeApiError, isApiRequestError } from '@/lib/api/api-request';

import type { FeedState, FeedStore } from './feed-store';
import { toFeed } from './to-feed';

const NO_MESSAGES: ThreadMessageLike[] = [];
const noSubscription = (): (() => void) => () => {};

/** The text of a composer message; attachments are hidden (D-04), so only text parts count. */
function textOf(message: AppendMessage): string {
  return message.content
    .map((part) => (part.type === 'text' ? part.text : ''))
    .join('');
}

/** Where a composer stands: its message carries this target's chip and plan mode (Invariant 4, turn-context KD-2). */
type ComposerSeat = { composerSeed: ComposerSeed; target: SeedTarget };

/** The record chip of the seat; the action chip never travels with a message: its composer starts a test run instead. */
function recordChipOf({
  composerSeed,
  target,
}: ComposerSeat): ChipRecord | undefined {
  const chip = composerSeed.getState().chips.get(target);
  return chip === undefined || 'action' in chip ? undefined : chip;
}

const isRecordNotFound = (error: unknown): boolean =>
  isApiRequestError(error) && error.code === LibraryErrorCode.RECORD_NOT_FOUND;

/**
 * Sends through the store. A refused or lost message is already logged by the store and kept in
 * `sendFailure`, which the composer shows with its text (KD-4, MC-27); assistant-ui gets no error,
 * because an error there would not return the text and would mark nothing the UXRD asks for.
 * The chip leaves the field once the message is accepted, or when the server cannot start its record
 * (404 `RECORD_NOT_FOUND`, DC-10); any other failure keeps it for the next try (KD-5). Plan mode goes with the
 * message and turns off once it is accepted; a failure keeps it on (turn-context AC-09.1).
 */
async function sendToFeed(
  feed: FeedStore,
  text: string,
  seat?: ComposerSeat,
  choice?: ModelChoice,
): Promise<void> {
  const chip = seat === undefined ? undefined : recordChipOf(seat);
  const plan = seat?.composerSeed.getState().plans.has(seat.target) ?? false;
  try {
    await feed.send(text, chip, { choice, plan });
  } catch (error) {
    // Handled by the store: logged once in its command wrapper and recorded as `sendFailure`.
    if (seat !== undefined && chip !== undefined && isRecordNotFound(error))
      seat.composerSeed.clear(seat.target, chip);
    return;
  }
  if (seat === undefined) return;
  if (chip !== undefined) seat.composerSeed.clear(seat.target, chip);
  if (plan) seat.composerSeed.setPlan(seat.target, false);
}

function useFeedState(feed: FeedStore | null): FeedState | null {
  return useSyncExternalStore(
    feed === null ? noSubscription : feed.subscribe,
    () => (feed === null ? null : feed.getState()),
    () => (feed === null ? null : feed.getState()),
  );
}

/**
 * assistant-ui over a feed store (design-web.md, KD-1, Contract «useFeedRuntime»): messages from
 * `toFeed`, `onNew` → `send`, `isLoading` until the first read, `hasEarlier` and `onLoadEarlier` for an earlier window. No `isRunning`, `onCancel`, `onEdit`
 * or `onReload`: with `isRunning` the library disables "Send", and FR-16 keeps sending open.
 * `feed` is null for a conversation not created yet; `send` then decides where the text goes.
 */
export function useFeedRuntime(
  feed: FeedStore | null,
  send: (text: string) => Promise<void> = (text) =>
    feed === null ? Promise.resolve() : sendToFeed(feed, text),
): AssistantRuntime {
  const state = useFeedState(feed);
  const messages = useMemo(
    () =>
      state === null || state.view === null
        ? NO_MESSAGES
        : toFeed(state.view, state.draft, state.optimistic),
    [state],
  );

  return useExternalStoreRuntime<ThreadMessageLike>({
    messages,
    convertMessage: (message) => message,
    isLoading: state !== null && !state.loaded && state.loadError === null,
    // "Show earlier messages" (live-feed KD-2); the store keeps a failure itself and never rejects here.
    hasEarlier: state?.view?.hasOlder ?? false,
    ...(feed !== null && { onLoadEarlier: feed.loadEarlier }),
    onNew: (message) => send(textOf(message)),
  });
}

/**
 * The conversation's runtime, called by the thread list's `runtimeHook` once per hosted thread.
 * An item without `remoteId` creates the conversation on its first message: `initialize()` of the
 * list item, then the stream watches it (≤ 1 s, so the first parts of the answer are not lost), then
 * the message is sent (KD-1, KD-2). Once the feed shows the first model answer, the item asks for
 * its title once (spike S-1, c): the library asks only right after `initialize()`, before any answer.
 * Every message carries the chip of its own composer target (custom-agents KD-5): the conversation's
 * id, or `NEW_THREAD_TARGET` for the first message of a new one.
 */
export function useThreadFeedRuntime(
  services: ShellServices,
): AssistantRuntime {
  const aui = useAui();
  const itemId = useAuiState((s) => s.threadListItem.id);
  const itemRemoteId = useAuiState((s) => s.threadListItem.remoteId);
  const titled = useAuiState(
    (s) => (s.threadListItem.title ?? '').trim() !== '',
  );
  // `initialize()` resolves before the item's state carries the remoteId (spike S-1, a).
  const [createdId, setCreatedId] = useState<string | undefined>(undefined);
  const remoteId = itemRemoteId ?? createdId;

  const feed = useMemo(
    () =>
      remoteId === undefined
        ? null
        : services.feeds.forThread(remoteId, itemId),
    [services, remoteId, itemId],
  );

  const send = useCallback(
    async (text: string): Promise<void> => {
      const { composerSeed } = services;
      if (feed !== null && remoteId !== undefined)
        return sendToFeed(feed, text, { composerSeed, target: remoteId });
      // The seam of the spike on a chip in a new conversation (custom-agents KD-5): the new conversation's chip and
      // plan mode are read before `initialize()`, which gives the item its remoteId and so moves the composer to
      // another target.
      const fresh = { composerSeed, target: NEW_THREAD_TARGET };
      const carried =
        recordChipOf(fresh) !== undefined ||
        composerSeed.getState().plans.has(NEW_THREAD_TARGET);
      // turn-context KD-1: the choice stays on the new conversation's composer until the first message is accepted.
      const choice = composerSeed.getState().choices.get(NEW_THREAD_TARGET);
      const { setNewThreadSendFailure } = services.status.getState();
      setNewThreadSendFailure(null);
      let created: string;
      try {
        ({ remoteId: created } = await aui.threadListItem.initialize());
      } catch (error) {
        logger.error(
          '[web-shell] thread create failed',
          describeApiError(error),
        );
        // The library returns the text to the composer for this error only; the chip stays at `new`.
        throw new MessageNotSentError();
      }
      setCreatedId(created);
      // The chip and plan mode follow their conversation: the created one's field holds them until the send is accepted.
      if (carried) composerSeed.move(NEW_THREAD_TARGET, created);
      await services.live.watch(`thread:${created}`);
      const createdFeed = services.feeds.forThread(created, itemId);
      await sendToFeed(
        createdFeed,
        text,
        { composerSeed, target: created },
        choice,
      );
      const failure = createdFeed.getState().sendFailure;
      if (failure === null) {
        composerSeed.choose(NEW_THREAD_TARGET, null);
        return;
      }
      // The first message was not accepted, so the conversation is empty: it is removed, and its failure
      // (text and notice), chip and plan mode go back to the new conversation's composer. A copy of the failure: the
      // composer returns the text of each failure object once.
      setNewThreadSendFailure({ ...failure });
      composerSeed.move(created, NEW_THREAD_TARGET);
      services.listAdapter.markEmpty(created);
      // The list adapter logs the outcome; the library opens a new conversation, which moves the URL to `/`.
      aui.threadListItem.delete();
    },
    [aui, feed, itemId, remoteId, services],
  );

  const hasModelAnswer = useSyncExternalStore(
    feed === null ? noSubscription : feed.subscribe,
    () =>
      feed
        ?.getState()
        .view?.entries.some((entry) => entry.kind === 'model_answer') ?? false,
    () => false,
  );
  const titleRequestedRef = useRef(false);
  useEffect(() => {
    if (!hasModelAnswer || titled || titleRequestedRef.current) return;
    titleRequestedRef.current = true;
    aui.threadListItem.generateTitle();
  }, [aui, hasModelAnswer, titled]);

  // A test run's agent created or renamed: the server has renamed the conversation and the library holds the agent.
  // `undefined` until the first read, so opening a conversation re-reads nothing.
  const agentName = useSyncExternalStore(
    feed === null ? noSubscription : feed.subscribe,
    () => {
      const state = feed?.getState();
      return state?.loaded === true
        ? (state.view?.training?.run?.agent?.name ?? null)
        : undefined;
    },
    () => undefined,
  );
  const seenAgentRef = useRef(agentName);
  useEffect(() => {
    const seen = seenAgentRef.current;
    seenAgentRef.current = agentName;
    if (seen === undefined || agentName == null || agentName === seen) return;
    aui.threadListItem.generateTitle();
    void services.libraryIndex.refresh();
  }, [aui, agentName, services]);

  return useFeedRuntime(feed, send);
}
