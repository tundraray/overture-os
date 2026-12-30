// oxlint-disable-next-line typescript/triple-slash-reference -- an app that compiles this file must see the ambient types too
/// <reference path="./assistant-ui-tap-react-shim.d.ts" />
'use client';

import {
  useAui,
  useAuiState,
  useExternalStoreRuntime,
  type AppendMessage,
  type AssistantRuntime,
  type ExternalThreadQueueAdapter,
  type QueueItemState,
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
  choosesTrainer,
  chosenRecords,
  inPlanMode,
  LibraryErrorCode,
  type MessageTool,
  type ModelChoice,
  type Screen,
} from '@overture-os/contracts';

import type { AppLogger, CliOnComputer } from '../../../app-platform';
import { focusShellTarget } from '../../../focus';

import {
  quotedText,
  describeApiError,
  isApiRequestError,
  isActionChip,
  isCliChip,
  isRecordChip,
  returnMessage,
  screenOf,
  NEW_THREAD_TARGET,
  TEST_RUN_ACTION,
  type CliChip,
  type ComposerFile,
  type ComposerSeed,
  type Pill,
  type SeedTarget,
  type SendFailure,
  type FeedState,
  type FeedStore,
  isBusy,
  isThreadTaken,
  liveTail,
  settledFeed,
  type FeedView,
} from '@overture-os/client';

import { stepsFirst, turnPathOf } from '../thread/turn-chain';
import { cliSendOf, isFolderError, PlaceError } from '../cli/cli-place';
import { standsAlone, type FeedWidgets } from './feed-widgets';
import type { ShellServices } from '../../../lib/shell/shell-services';
import { isQuoteInfo } from '../quote';
import { noSubscription } from '../../../no-subscription';

/** A part of a message's content as the feed gives it. */
type TurnContentPart = Exclude<ThreadMessageLike['content'], string>[number];

const NO_MESSAGES: ThreadMessageLike[] = [];
/** One function for every render: the library translates the whole feed again when it changes. */
const convertMessage = (message: ThreadMessageLike): ThreadMessageLike =>
  message;
/** One empty list, so the composer sees no change in the queue on every render. */
const NO_QUEUE_ITEMS: readonly QueueItemState[] = [];

/**
 * The text of a composer message; attachments are hidden (D-04), so only text parts count. The field's quote, which the
 * library carries in the message's metadata, goes first (composer-context KD-3): the send contract keeps one text.
 */
function textOf(message: AppendMessage): string {
  const text = message.content
    .map((part) => (part.type === 'text' ? part.text : ''))
    .join('');
  const quote = message.metadata.custom['quote'];
  // The library sends nothing without text, so a quote never goes alone here.
  return quotedText(isQuoteInfo(quote) ? quote.text : undefined, text) ?? text;
}

/** Where a composer stands: its message carries this target's chips, pills and plan mode (Invariant 4, turn-context KD-2). */
export type ComposerSeat = {
  composerSeed: ComposerSeed;
  target: SeedTarget;
  /** Where a message for a CLI has its folder and files prepared; absent in a browser. */
  computer?: CliOnComputer | undefined;
};

/**
 * What the user chose in the seat, as a message carries it: the trainer when the action chip stands — it replaces every
 * other chip, and plan mode does not apply to it (turn-context KD-2) — else its records, then plan mode.
 */
export function seatTools({
  composerSeed,
  target,
}: ComposerSeat): MessageTool[] {
  const { chips, plans } = composerSeed.getState();
  const seated = chips.get(target) ?? [];
  if (seated.some(isActionChip)) return [{ kind: 'trainer' }];
  const records = seated.filter(isRecordChip);
  return plans.has(target) ? [...records, { kind: 'plan' }] : records;
}

const isRecordNotFound = (error: unknown): boolean =>
  isApiRequestError(error) && error.code === LibraryErrorCode.RECORD_NOT_FOUND;

/** What a composer's message carries besides its text and the seat's tools and pills. */
type SeatExtras = {
  /** The model choice of a conversation's first message (turn-context KD-1). */
  choice?: ModelChoice;
  /** The tiles the send took from the seat (conversation-files KD-1): uploaded or still uploading. */
  files?: readonly ComposerFile[];
  /** The document or file open beside the field at the press. */
  screen?: Screen | undefined;
  /** The new chat whose message creates the conversation, which a failure removes. */
  createdFrom?: SeedTarget;
};

/**
 * Sends through the store. A refused or lost message is already logged by the store and kept in
 * `sendFailure`, which the composer shows with its text (KD-4, MC-27); assistant-ui gets no error,
 * because an error there would not return the text and would mark nothing the UXRD asks for.
 * The chips, pills and plan mode are taken at the press, as the tiles are, so a message sent while this one waits does
 * not carry them again (conversation-files KD-3); the pills go as references, without their titles (composer-context
 * KD-2), and the optimistic entry shows them until the re-read. A failure puts them back for the next try (KD-5, turn-context AC-09.1, composer-context Invariant 4): the
 * pills always, the action chip while the seat has no chip, the records unless the action chip was put meanwhile or the
 * message's only record is the one the server cannot start (404 `RECORD_NOT_FOUND`, DC-10); of several the user
 * removes the missing one himself. The message's tiles go back with its text through `sendFailure` (conversation-files KD-1, Invariant 1).
 */
async function sendToFeed(
  feed: FeedStore,
  text: string,
  seat?: ComposerSeat,
  { choice, files = [], screen, createdFrom }: SeatExtras = {},
): Promise<void> {
  const { tools, pills, cliChip } =
    seat === undefined
      ? { tools: [], pills: [], cliChip: undefined }
      : takeSeat(seat);
  const from = createdFrom ?? seat?.target;
  const cli =
    seat === undefined || from === undefined
      ? undefined
      : cliSendOf(feed, {
          composerSeed: seat.composerSeed,
          threadId: seat.target,
          from,
          chip: cliChip,
          computer: seat.computer,
        });
  const chosen =
    seat === undefined || from === undefined
      ? undefined
      : takeCliChoice(seat.composerSeed, from);
  try {
    await feed.send(text, {
      tools,
      choice,
      files,
      pills,
      // A CLI works with the folder's files, not with what is open beside the chat.
      screen: cli === undefined ? screen : undefined,
      createsConversation: createdFrom !== undefined,
      cli,
    });
  } catch (error) {
    // Handled by the store: logged once in its command wrapper and recorded as `sendFailure`.
    if (seat === undefined || from === undefined || chosen === undefined)
      return;
    // Read before the chip goes back: a chip put in the field clears the model chosen there.
    const { chips, cliChoices, folders } = seat.composerSeed.getState();
    putBack(seat, { tools, pills, cliChip, error });
    // Another CLI chosen meanwhile has models of its own.
    if (cliChip !== undefined && chips.get(from)?.some(isCliChip) === true)
      return;
    seat.composerSeed.chooseCli(from, cliChoices.get(from) ?? chosen.choice);
    seat.composerSeed.chooseFolder(from, folders.get(from) ?? chosen.folder);
  }
}

/** Takes the model and the folder chosen for a CLI at `target`: once the message went, the conversation keeps both. */
function takeCliChoice(composerSeed: ComposerSeed, target: SeedTarget) {
  const { cliChoices, folders } = composerSeed.getState();
  composerSeed.chooseCli(target, null);
  composerSeed.chooseFolder(target, null);
  return {
    choice: cliChoices.get(target) ?? null,
    folder: folders.get(target) ?? null,
  };
}

/**
 * Takes what a message carries from its seat besides the text and tiles: the action or CLI chip, the records, plan mode and
 * the pills. The send takes them at the press, and «Send later» once its message was accepted (composer-context KD-5).
 */
export function takeSeat(seat: ComposerSeat): {
  tools: readonly MessageTool[];
  pills: readonly Pill[];
  cliChip: CliChip | undefined;
} {
  const { composerSeed, target } = seat;
  const tools = seatTools(seat);
  const pills = composerSeed.takePills(target);
  const chips = composerSeed.getState().chips.get(target);
  const cliChip = chips?.find(isCliChip);
  const alone = cliChip ?? chips?.find(isActionChip);
  if (alone !== undefined) composerSeed.removeChip(target, alone);
  for (const record of chosenRecords(tools))
    composerSeed.removeChip(target, record);
  composerSeed.setPlan(target, false);
  return { tools, pills, cliChip };
}

/** A message that did not go gives the seat back its chips, pills and plan mode (see `sendToFeed`). */
function putBack(
  { composerSeed, target }: ComposerSeat,
  {
    tools,
    pills,
    cliChip,
    error,
  }: {
    tools: readonly MessageTool[];
    pills: readonly Pill[];
    cliChip: CliChip | undefined;
    error: unknown;
  },
): void {
  if (inPlanMode(tools)) composerSeed.setPlan(target, true);
  composerSeed.addPills(target, pills);
  const { chips, texts } = composerSeed.getState();
  if (choosesTrainer(tools)) {
    if (chips.get(target) === undefined)
      composerSeed.put(target, {
        action: TEST_RUN_ACTION,
        text: texts.get(target),
      });
    return;
  }
  if (cliChip !== undefined) {
    if (chips.get(target) === undefined)
      composerSeed.put(target, { cli: cliChip, text: texts.get(target) });
    return;
  }
  const records = chosenRecords(tools);
  if (
    (records.length === 1 && isRecordNotFound(error)) ||
    chips.get(target)?.some(isActionChip) === true
  )
    return;
  for (const record of records)
    composerSeed.put(target, { record, text: texts.get(target) });
}

/**
 * The send of a conversation's own field: its tiles, chips, pills and plan mode go with the text (Invariant 4); a second
 * submit while the first is on its way finds the tiles taken, and an empty message is nothing to send. The beside
 * conversation's tab sends through it (feed-widgets design-beside.md, KD-2).
 */
export function sendFromSeat(
  feed: FeedStore,
  text: string,
  seat: ComposerSeat,
  screen?: Screen,
): Promise<void> {
  // conversation-files KD-2: the tiles are taken where the chips are read.
  const { composerSeed, target } = seat;
  const files = composerSeed.takeFiles(target);
  if (text === '' && files.length === 0) return Promise.resolve();
  // Only the assistant's conversation has a field, with a choice kept in it, before its first message.
  const choice = composerSeed.getState().choices.get(target);
  const sent = sendToFeed(feed, text, seat, { choice, files, screen });
  return composerSeed.sending(
    choice === undefined
      ? sent
      : sent.then(() => {
          if (feed.getState().sendFailure === null)
            composerSeed.choose(target, null);
        }),
  );
}

function useFeedState(feed: FeedStore | null): FeedState | null {
  return useSyncExternalStore(
    feed === null ? noSubscription : feed.subscribe,
    () => (feed === null ? null : feed.getState()),
    () => (feed === null ? null : feed.getState()),
  );
}

/** The queue lane's operations the feed has no use for: the tray shows the server's pending list and edits nothing. */
const noQueueEdit = (): never => {
  throw new Error('The feed queue does not move, edit or remove a message');
};

/**
 * The library's queue over the server's: a message sent while the agent works goes to the server at once, which keeps
 * it pending and the tray shows it (FR-09). The library holds no items of its own, so it never re-sends one.
 */
function feedQueue(
  send: (text: string) => Promise<void>,
): ExternalThreadQueueAdapter {
  const enqueue = (message: AppendMessage): void => {
    // `send` handles its own failure (`sendToFeed`); a working feed always exists, so it never rejects here.
    void send(textOf(message));
  };
  return {
    items: NO_QUEUE_ITEMS,
    steerItems: NO_QUEUE_ITEMS,
    enqueue,
    steer: enqueue,
    move: noQueueEdit,
    edit: noQueueEdit,
    remove: noQueueEdit,
  };
}

/** The messages with the steps of each turn's chain first; whether a call is a step reads the registry's `tools`. */
function chainsFirst(
  messages: readonly ThreadMessageLike[],
  tools: FeedWidgets['tools'],
  kind: FeedView['kind'],
): ThreadMessageLike[] {
  const pathOf = (part: TurnContentPart) =>
    turnPathOf(
      part,
      // The feed gives every call its arguments; the library's part type leaves them optional.
      part.type === 'tool-call' &&
        standsAlone(tools, { ...part, args: part.args ?? {} }, kind),
    );
  return messages.map((message) =>
    message.role === 'assistant' && Array.isArray(message.content)
      ? { ...message, content: stepsFirst(message.content, pathOf) }
      : message,
  );
}

/**
 * The feed's messages. The settled ones are built once per read of the history, so a piece of the answer builds only
 * the live tail and leaves every other message the same object, which the library does not translate again.
 */
function useFeedMessages(
  state: FeedState | null,
  tools: FeedWidgets['tools'],
): ThreadMessageLike[] {
  const view = state?.view ?? null;
  const reasoningTimes = state?.reasoningTimes;
  const settled = useMemo(() => {
    if (view === null || reasoningTimes === undefined) return null;
    const feed = settledFeed(view, reasoningTimes);
    return { ...feed, messages: chainsFirst(feed.messages, tools, view.kind) };
  }, [view, reasoningTimes, tools]);
  return useMemo(() => {
    if (state === null || settled === null) return NO_MESSAGES;
    const tail = liveTail(settled, state.draft, state.optimistic);
    return [
      ...settled.messages,
      ...chainsFirst(tail, tools, settled.view.kind),
    ];
  }, [state, settled, tools]);
}

/**
 * assistant-ui over a feed store (design-web.md, KD-1, Contract «useFeedRuntime»): messages from
 * `useFeedMessages`, `onNew` → `send`, `isLoading` until the first read, `hasEarlier` and `onLoadEarlier` for an earlier window.
 * `isRunning` is the feed's own agent working or waiting for a decision (`isBusy`; background agents do not count); with it the library
 * would close "Send", so the `queue` keeps it open and takes the message straight to the server (FR-09). `onCancel`
 * interrupts this feed's agent: the composer's `ComposerPrimitive.Cancel` is "Interrupt" (agent-platform KD-1). No
 * `onEdit` or `onReload`.
 * `feed` is null for a conversation not created yet; `send` then decides where the text goes. It has no `queue`: with one
 * the library waits for the creation before `send` and loses the text when it fails.
 */
export function useFeedRuntime(
  feed: FeedStore | null,
  tools: FeedWidgets['tools'],
  send: (text: string) => Promise<void> = (text) =>
    feed === null ? Promise.resolve() : sendToFeed(feed, text),
): AssistantRuntime {
  const state = useFeedState(feed);
  const messages = useFeedMessages(state, tools);
  const queue = useMemo(() => feedQueue(send), [send]);

  return useExternalStoreRuntime<ThreadMessageLike>({
    messages,
    convertMessage,
    isLoading: state !== null && !state.loaded && state.loadError === null,
    isRunning: isBusy(state?.view ?? null),
    // "Show earlier messages" (live-feed KD-2); the store keeps a failure itself and never rejects here.
    hasEarlier: state?.view?.hasOlder ?? false,
    ...(feed !== null && {
      queue,
      onLoadEarlier: feed.loadEarlier,
      // The store logs a refused interrupt once; the library would log the rejection again.
      onCancel: () => feed.interrupt().catch(() => {}),
    }),
    onNew: (message) => send(textOf(message)),
  });
}

/**
 * Whether the first message that failed so surely left no conversation on the server: its files did not upload or its
 * folder was not prepared, so it was not sent, or the server refused it. After a lost answer or a server error the
 * message may have been saved.
 */
export function neverSaved({
  uploadFailed,
  cause,
}: Pick<SendFailure, 'uploadFailed' | 'cause'>): boolean {
  if (uploadFailed || cause instanceof PlaceError) return true;
  const status = isApiRequestError(cause) ? cause.status : undefined;
  return status !== undefined && status >= 400 && status < 500;
}

/**
 * The conversation's runtime, called by the thread list's `runtimeHook` once per hosted thread.
 * An item without `remoteId` creates the conversation on its first message: `initialize()` of the
 * list item, then the stream watches it (≤ 1 s, so the first parts of the answer are not lost), then
 * the message is sent (KD-1, KD-2). Once the feed shows the first model answer, the item asks for
 * its title once (spike S-1, c): the library asks only right after `initialize()`, before any answer.
 * Every message carries the chips of its own composer target (custom-agents KD-5): the conversation's
 * id, or the page's new chat for the first message of a new one.
 */
export function useThreadFeedRuntime(
  services: ShellServices,
  logger: AppLogger,
  computer?: CliOnComputer,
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

  const sendFirst = useCallback(
    async (text: string): Promise<void> => {
      const { composerSeed, listAdapter, panel } = services;
      // The user may be on another page by the time of an answer.
      const target = listAdapter.newChat();
      // Another page's message is creating this thread's conversation: the text waits in its own field.
      if (isThreadTaken(services.status.getState(), itemId, target)) {
        composerSeed.append(target, text);
        return;
      }
      // The tiles are taken before a new conversation is created.
      const files = composerSeed.takeFiles(target);
      if (text === '' && files.length === 0) return;
      const screen = screenOf(panel.getState(), target);
      // The library empties the field, whose hook may no longer be on this page to save that.
      composerSeed.type(target, '');
      composerSeed.quote(target, undefined);
      // turn-context KD-1: the choice stays on the new conversation's composer until the first message is accepted.
      const choice = composerSeed.getState().choices.get(target);
      const { setNewThreadSendFailure, setCreatingFrom } =
        services.status.getState();
      setNewThreadSendFailure(null);
      setCreatingFrom(itemId, target);
      const cliChip = composerSeed
        .getState()
        .chips.get(target)
        ?.find(isCliChip);
      /** The chips and plan mode stay at the new chat: they are taken only from a created conversation's seat. */
      const notCreated = (cause: unknown): void => {
        setCreatingFrom(itemId, null);
        returnMessage(composerSeed, target, { text, files });
        // The library would return the text to the field on screen, which may be another page's by now.
        setNewThreadSendFailure({
          target,
          text,
          files,
          uploadFailed: false,
          sendKey: crypto.randomUUID(),
          cause,
          context: { where: 'first_message' },
        });
      };
      if (
        cliChip !== undefined &&
        target === NEW_THREAD_TARGET &&
        !composerSeed.getState().folders.has(target)
      ) {
        notCreated(
          new PlaceError({ status: 'folder_not_chosen' }, cliChip.cli, null),
        );
        focusShellTarget('folder', logger, { byCommand: true });
        return;
      }
      let created: string;
      try {
        ({ remoteId: created } = await aui.threadListItem.initialize());
      } catch (error) {
        logger.error(
          '[web-shell] thread create failed',
          describeApiError(error),
        );
        notCreated(error);
        return;
      }
      setCreatedId(created);
      // The chips, pills, plan mode and what was typed since follow their conversation: the created one's field holds
      // them until the send is accepted.
      if (cliChip !== undefined)
        listAdapter.startsWithCli(created, cliChip.cli);
      composerSeed.move(target, created);
      panel.move(target, created);
      // The created conversation is already watched (the list adapter's `initialize`), so its answer is not lost.
      const createdFeed = services.feeds.forThread(created, itemId);
      await sendToFeed(
        createdFeed,
        text,
        { composerSeed, target: created, computer },
        { choice, files, screen, createdFrom: target },
      );
      const { sendFailure: failure } = createdFeed.getState();
      if (failure === null) {
        composerSeed.choose(target, null);
        return;
      }
      // A message sent after the first still waits in this conversation: the conversation stays for it, and its
      // composer returns the first message's failure.
      if (!failure.conversationRemoved) return;
      // The first message did not go — refused, or a file failed to upload — so the conversation is empty: it is
      // removed, and its failure (text, tiles and notice), chips, pills and plan mode go back to the new conversation's
      // composer. A copy of the failure: the composer returns each failure object once; a tile returned twice stands once.
      setNewThreadSendFailure({
        ...failure,
        target,
        threadId: created,
        // A refusal for the CLI's plugin names it.
        ...(cliChip !== undefined && {
          context: { ...failure.context, name: cliChip.name },
        }),
      });
      composerSeed.move(created, target);
      panel.move(created, target);
      if (neverSaved(failure)) listAdapter.markUnsaved(created);
      else listAdapter.markEmpty(created);
      // The library opens a new conversation, which moves the URL back to the page of the new chat.
      aui.threadListItem.delete();
      if (isFolderError(failure.cause))
        focusShellTarget('folder', logger, { byCommand: true });
    },
    [aui, computer, itemId, logger, services],
  );
  const send = useCallback(
    (text: string): Promise<void> => {
      const { composerSeed, panel } = services;
      return feed !== null && remoteId !== undefined
        ? sendFromSeat(
            feed,
            text,
            { composerSeed, target: remoteId, computer },
            screenOf(panel.getState(), remoteId),
          )
        : composerSeed.sending(sendFirst(text));
    },
    [computer, feed, remoteId, sendFirst, services],
  );

  const hasModelAnswer = useSyncExternalStore(
    feed === null ? noSubscription : feed.subscribe,
    () =>
      feed
        ?.getState()
        .view?.entries.some(
          (entry) =>
            entry.kind === 'model_answer' &&
            entry.content.parentCallId === undefined,
        ) ?? false,
    () => false,
  );
  // The assistant's conversation is called by the assistant's name and gets no title.
  const askTitle = useCallback(async (): Promise<void> => {
    if (
      remoteId !== undefined &&
      !(await services.currentUser.isAssistant(remoteId))
    )
      aui.threadListItem.generateTitle();
  }, [aui, remoteId, services]);
  const titleRequestedRef = useRef(false);
  useEffect(() => {
    if (!hasModelAnswer || titled || titleRequestedRef.current) return;
    titleRequestedRef.current = true;
    void askTitle();
  }, [askTitle, hasModelAnswer, titled]);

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
    void askTitle();
    void services.libraryIndex.refresh();
  }, [askTitle, agentName, services]);

  return useFeedRuntime(feed, services.slots.feedWidgets.tools, send);
}
