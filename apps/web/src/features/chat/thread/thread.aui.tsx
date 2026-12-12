'use client';

import { useAttachFiles } from '@/features/chat/thread/composer-file-row';
import { FileDropZone } from '@/features/chat/thread/file-drop-zone';
import {
  alignInUpperThird,
  SearchMarkProvider,
  UPPER_THIRD_CLASS,
  useFeedSearchMark,
  type SearchMark,
} from '@/features/chat/feed/search-target';
import { NewDivider } from '@/features/chat/cards/event-line';
import { NestedFeedContext } from '@/features/chat/cards/run-card';
import { TooltipIconButton } from '@/components/tooltip-icon-button';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { useShellServices } from '@/lib/shell/shell-services';
import {
  FeedRuntimeProvider,
  useFeed,
  useFeedSelector,
} from '@/features/chat/feed/feed-context';
import { useSeenMark } from '@/features/chat/feed/use-seen-mark';
import { useFeedRuntime } from '@/features/chat/feed/use-feed-runtime';
import {
  feedSeqOf,
  newDividerSeq,
  windowStartOf,
  type UnreadRange,
} from '@/features/chat/feed/to-feed';
import { useTranslations } from 'next-intl';
import { type SeedTarget } from '@/lib/shell/composer-seed';
import { cn } from '@/lib/utils';
import {
  AuiIf,
  type AssistantState,
  SuggestionPrimitive,
  ThreadPrimitive,
  useAui,
  useAuiState,
} from '@assistant-ui/react';
import { ArrowDownIcon } from 'lucide-react';
import {
  createContext,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  type FC,
  type ReactNode,
  type RefObject,
} from 'react';
import { PageFade, pageColumn, useScrolled } from '@/components/page-container';
import { ShellWelcome } from '@/features/chat/thread/shell-welcome';
import {
  PlaceQuoteContext,
  QuoteInComposer,
  SelectionActions,
  type PlaceQuote,
} from './selection-actions';
import { focusShellTarget } from '@/lib/focus';
import {
  type ThreadComponents,
  EMPTY_COMPONENTS,
  ThreadComponentsContext,
  TaskHiddenContext,
  feedKindOf,
} from '@/features/chat/thread/thread-context';
import {
  FeedPartMessage,
  AssistantMessage,
} from '@/features/chat/thread/message.aui';
import { UserMessage } from '@/features/chat/thread/user-message.aui';
import { Composer } from '@/features/chat/thread/composer.aui';
import {
  PlaceTextContext,
  usePlaceText,
} from '@/features/chat/thread/place-text';
import { useBesideTab, useComposerFocusTarget } from '@/lib/shell/beside-tab';
import {
  SeededComposer,
  TrainerComposer,
} from '@/features/chat/thread/seeded-composer.aui';
import { FeedTray } from '@/features/chat/thread/feed-tray.aui';

export type ThreadProps = {
  components?: ThreadComponents | undefined;
  /**
   * The thread the page shows is still resolving or loading its history: the feed is only the
   * skeleton, the composer stays docked and editable, sending is blocked until the history arrives.
   */
  historyPending?: boolean | undefined;
  /** The composer's placeholder: the conversation's by default, MC-12 on an agent page. */
  composerPlaceholder?: string | undefined;
  /**
   * The conversation's `composerSeed` target (custom-agents KD-5): its id, or `NEW_THREAD_TARGET` on `/`.
   * The composer takes the target's template text once and shows its chip; without it — no seed.
   */
  seedTarget?: SeedTarget | undefined;
};

// Startup exposes a loading placeholder thread; treat it as a new chat so
// the composer mounts centered. Loads after startup keep the docked layout.
const isNewChatView = (s: AssistantState) =>
  s.thread.messages.length === 0 &&
  (!s.thread.isLoading || s.threads.isLoading);

// A switched thread that is still fetching its history: skeleton, not welcome.
const isHistoryLoadingView = (s: AssistantState) =>
  s.thread.messages.length === 0 &&
  s.thread.isLoading &&
  !s.thread.isDisabled &&
  !s.threads.isLoading;

/** TH-05: feed skeleton; fades in after 150 ms so fast loads do not flash. */
const ThreadHistorySkeleton: FC = () => {
  const t = useTranslations('chat');
  return (
    <div
      data-slot="aui_thread-history-skeleton"
      role="status"
      aria-label={t('historyLoading')}
      className="animate-in fade-in fill-mode-both flex flex-col gap-y-6 [animation-delay:150ms] [animation-duration:200ms]"
    >
      <span className="sr-only">{t('historyLoading')}</span>
      <Skeleton className="ml-auto h-11.5 w-2/5 rounded-2xl" />
      <div className="flex flex-col gap-y-2">
        <Skeleton className="h-4 w-11/12" />
        <Skeleton className="h-4 w-4/5" />
        <Skeleton className="h-4 w-3/5" />
      </div>
      <Skeleton className="ml-auto h-11.5 w-1/3 rounded-2xl" />
      <div className="flex flex-col gap-y-2">
        <Skeleton className="h-4 w-10/12" />
        <Skeleton className="h-4 w-2/3" />
      </div>
    </div>
  );
};

export const Thread: FC<ThreadProps> = ({
  components = EMPTY_COMPONENTS,
  historyPending = false,
  composerPlaceholder,
  seedTarget,
}) => {
  const t = useTranslations('chat');
  const isNewChat = useAuiState(isNewChatView);

  return (
    <ThreadComponentsContext.Provider value={components}>
      <NestedFeedContext.Provider value={renderNestedFeed}>
        <ThreadRoot
          isEmpty={isNewChat && !historyPending}
          historyPending={historyPending}
          placeholder={composerPlaceholder ?? t('placeholder')}
          seedTarget={seedTarget}
        />
      </NestedFeedContext.Provider>
    </ThreadComponentsContext.Provider>
  );
};

const ThreadRoot: FC<{
  isEmpty: boolean;
  historyPending: boolean;
  placeholder: string;
  seedTarget: SeedTarget | undefined;
}> = ({ isEmpty, historyPending, placeholder, seedTarget }) => {
  const {
    Welcome = ShellWelcome,
    DeletedNotice,
    ArchivedNotice,
    FeedHeader,
    Feed,
  } = useContext(ThreadComponentsContext);
  // A chat's `training` carries the test run it started (create-and-test KD-9): the chat stays an ordinary one.
  const training = useFeedSelector((state) => {
    const own = state.view?.training ?? null;
    return own !== null && !own.isRoot && own.run !== null ? null : own;
  }, null);
  const t = useTranslations('chat');
  const feedRef = useRef<HTMLDivElement>(null);
  const { scrolled, onScroll } = useScrolled();
  const mark = useFeedSearchMark(feedRef, historyPending);
  const { apiClient, slots } = useShellServices();
  const { TrainerFooter, TrainingLine } = slots;
  const unread = useSeenMark(useFeed(), apiClient);
  // conversation-files CF-03: the column takes files where a composer with tiles stands — the seeded one, or a
  // trainer's while it takes a message (trainer-continue TN-01).
  const attach = useAttachFiles(seedTarget);
  // A test run's trainer never takes a message: the user answers its cards (`closedReason` `test_run`).
  const trainer =
    training?.isRoot === true && !training.testRun ? training : null;
  const takesFiles =
    !DeletedNotice &&
    (training === null || (trainer !== null && trainer.closedReason === null));
  // trainer-continue KD-2: MC-1 in a training.
  const trainerPlaceholder = t('training.placeholder');
  const windowStart = useFeedSelector(
    (state) => (state.view === null ? null : windowStartOf(state.view)),
    null,
  );
  const dividerSeq = useAuiState((s) =>
    newDividerSeq(s.thread.messages, unread, windowStart),
  );
  useOpenOnNewDivider({
    feedRef,
    unread,
    dividerSeq,
    windowStart,
    mark,
    historyPending,
  });
  // KD-3: a quote goes over the field only where the seeded composer stands — the conversation and the beside one.
  const takesQuote =
    seedTarget !== undefined && !DeletedNotice && training === null;
  const placeQuote = usePlaceQuote();
  const placeText = usePlaceText();

  return (
    <PlaceQuoteContext value={takesQuote ? placeQuote : null}>
      <PlaceTextContext value={takesQuote ? placeText : null}>
        <SearchMarkProvider value={mark}>
          <NewDividerContext.Provider value={dividerSeq}>
            <FileDropZone attach={takesFiles ? attach : null}>
              <ThreadPrimitive.Root className="bg-background @container relative flex h-full flex-col">
                {/* KD-5: the viewport owns the feed's scrolling, so the feed takes the page column's fade and class. */}
                <PageFade visible={scrolled} />
                <ThreadPrimitive.Viewport
                  onScroll={onScroll}
                  // A sent turn stands at the top and the answer grows under it; the feed never follows the answer down
                  // (agent-platform KD-1, AC-06.1–06.3).
                  turnAnchor="top"
                  data-slot="aui_thread-viewport"
                  // Below 768 px the header lies over the feed (HD-01): the feed starts and anchors its turns under it.
                  className="relative flex flex-1 flex-col overflow-x-auto overflow-y-scroll scroll-smooth motion-reduce:scroll-auto max-md:pt-(--page-top,0px) max-md:scroll-pt-(--page-top,0px)"
                >
                  <div
                    ref={feedRef}
                    className={cn(
                      pageColumn('narrow'),
                      'flex flex-1 flex-col pt-2',
                      isEmpty && 'md:justify-center',
                    )}
                  >
                    {Feed ? (
                      <div
                        data-slot="aui_feed-replacement"
                        className="mb-6 px-2"
                      >
                        <Feed />
                      </div>
                    ) : historyPending ? (
                      <ThreadHistorySkeleton />
                    ) : (
                      <>
                        <AuiIf condition={isNewChatView}>
                          <Welcome />
                        </AuiIf>
                        <AuiIf condition={isHistoryLoadingView}>
                          <ThreadHistorySkeleton />
                        </AuiIf>

                        {FeedHeader && (
                          <div
                            data-slot="aui_feed-header"
                            className="mb-6 flex flex-col gap-y-3 px-2"
                          >
                            <FeedHeader />
                          </div>
                        )}

                        <ThreadLoadEarlier />

                        <div
                          data-slot="aui_message-group"
                          className="feed mb-4 empty:hidden"
                        >
                          <FeedMessages />
                        </div>
                      </>
                    )}

                    <ThreadPrimitive.ViewportFooter
                      className={cn(
                        // TH-04: 16 px under the composer to the card's edge plus the safe area; a docked composer has a
                        // 24 px fade above it into the feed.
                        'bg-background flex flex-col gap-2 overflow-visible pb-[max(1rem,env(safe-area-inset-bottom))]',
                        'before:from-background before:pointer-events-none before:absolute before:inset-x-0 before:-top-6 before:h-6 before:bg-linear-to-t before:to-transparent',
                        // Below 768 px the composer stays at the bottom even in an empty thread (D-10).
                        isEmpty
                          ? 'max-md:sticky max-md:bottom-0 max-md:mt-auto md:before:hidden'
                          : 'sticky bottom-0 mt-auto',
                      )}
                    >
                      <ThreadScrollToBottom />
                      {DeletedNotice ? (
                        <DeletedNotice />
                      ) : trainer !== null ? (
                        <TrainerFooter
                          training={trainer}
                          target={seedTarget}
                          composer={
                            <>
                              <FeedTray />
                              {seedTarget === undefined ? (
                                <Composer
                                  sendBlocked={historyPending}
                                  placeholder={trainerPlaceholder}
                                  chip={null}
                                />
                              ) : (
                                <TrainerComposer
                                  sendBlocked={historyPending}
                                  placeholder={trainerPlaceholder}
                                  target={seedTarget}
                                />
                              )}
                            </>
                          }
                        />
                      ) : training !== null ? (
                        <TrainingLine testRun={training.testRun} />
                      ) : (
                        <>
                          {ArchivedNotice && <ArchivedNotice />}
                          <FeedTray />
                          {seedTarget === undefined ? (
                            <Composer
                              sendBlocked={historyPending}
                              placeholder={placeholder}
                              chip={null}
                            />
                          ) : (
                            <SeededComposer
                              sendBlocked={historyPending}
                              placeholder={placeholder}
                              target={seedTarget}
                            />
                          )}
                        </>
                      )}
                      {!historyPending && (
                        <AuiIf
                          condition={(s) =>
                            isNewChatView(s) && s.composer.isEmpty
                          }
                        >
                          <ThreadSuggestions />
                        </AuiIf>
                      )}
                    </ThreadPrimitive.ViewportFooter>
                  </div>
                </ThreadPrimitive.Viewport>
                {takesQuote && <FeedSelectionActions />}
              </ThreadPrimitive.Root>
            </FileDropZone>
          </NewDividerContext.Provider>
        </SearchMarkProvider>
      </PlaceTextContext>
    </PlaceQuoteContext>
  );
};

/** The feed's quote over its field (`PlaceQuote`, composer-context SQ-02): this thread's composer, its focus target. */
function usePlaceQuote(): PlaceQuote {
  const aui = useAui();
  const { announcer } = useShellServices();
  const field = useComposerFocusTarget();
  return (quote) => {
    if (quote !== undefined) {
      aui.composer.setQuote(quote);
      document.getSelection()?.removeAllRanges();
    }
    focusShellTarget(field);
    announcer.getState().announce('announce.quoteInComposer');
  };
}

/**
 * The variant "Main conversation" (composer-context SQ-01): "Quote in message", then the screen's own button; the
 * variant "Beside conversation" puts its "To main chat" first (selection-actions.md, Variants).
 */
const FeedSelectionActions: FC = () => {
  const { SelectionAction: Extra } = useContext(ThreadComponentsContext);
  const extra = Extra === undefined ? null : <Extra />;
  const beside = useBesideTab() !== null;
  return (
    <SelectionActions>
      {beside && extra}
      <QuoteInComposer />
      {!beside && extra}
    </SelectionActions>
  );
};

/** The `seq` of the message the "New messages" divider stands before; null — no divider. */
const NewDividerContext = createContext<number | null>(null);

/** The feed's message list (feed-widgets KD-6): the conversation's feed, the agent page and a run's nested feed draw it. */
const FeedMessages: FC = () => (
  <ThreadPrimitive.Messages>{() => <ThreadMessage />}</ThreadPrimitive.Messages>
);

/**
 * A run's nested feed (feed-widgets KD-6, Flow 3): the message list on a second runtime over the feed store
 * around it — the agent's, from `AgentFeedProvider`. The conversation's own components, search mark and
 * "New messages" divider stop here: they belong to the feed of the screen. `withoutTask` drops the task message: a deep
 * agent's run shows its task line above the feed instead (agent-run-card.md, part 4).
 */
const NestedFeed: FC<{ withoutTask: boolean }> = ({ withoutTask }) => {
  const feed = useFeed();
  if (feed === null)
    throw new Error('NestedFeed must be used inside a FeedProvider');
  const runtime = useFeedRuntime(feed);
  return (
    <FeedRuntimeProvider runtime={runtime}>
      <ThreadComponentsContext.Provider value={EMPTY_COMPONENTS}>
        <SearchMarkProvider value={null}>
          <NewDividerContext.Provider value={null}>
            <TaskHiddenContext.Provider value={withoutTask}>
              <div
                data-slot="nested-feed"
                className="flex min-w-0 flex-col gap-y-2"
              >
                <ThreadLoadEarlier />
                <FeedMessages />
              </div>
            </TaskHiddenContext.Provider>
          </NewDividerContext.Provider>
        </SearchMarkProvider>
      </ThreadComponentsContext.Provider>
    </FeedRuntimeProvider>
  );
};

/** What `RunCard` draws under an open row: the thread hands it down (run-card.tsx, `NestedFeedContext`). */
const renderNestedFeed = (withoutTask: boolean): ReactNode => (
  <NestedFeed withoutTask={withoutTask} />
);

const NEW_DIVIDER_SELECTOR = '[data-slot="feed-divider"][data-variant="new"]';

/**
 * improvements Flow 3: a conversation with unread messages opens on the "New messages" divider in the upper third, once per
 * opening, with the search target's alignment. A search target wins: its mark stops this alignment and keeps it off.
 * Only the window the conversation opened with aligns (live-feed KD-3, AC-07.3): a divider that an earlier window
 * brings in leaves the feed where it is.
 */
function useOpenOnNewDivider({
  feedRef,
  unread,
  dividerSeq,
  windowStart,
  mark,
  historyPending,
}: {
  feedRef: RefObject<HTMLDivElement | null>;
  unread: UnreadRange | null;
  dividerSeq: number | null;
  windowStart: number | null;
  mark: SearchMark | null;
  historyPending: boolean;
}): void {
  const alignedFor = useRef<UnreadRange | null>(null);
  const openedWith = useRef<{ range: UnreadRange; start: number | null }>(null);
  useEffect(() => {
    if (unread !== null && openedWith.current?.range !== unread)
      openedWith.current = { range: unread, start: windowStart };
    if (
      unread === null ||
      dividerSeq === null ||
      mark !== null ||
      historyPending ||
      alignedFor.current === unread ||
      openedWith.current?.start !== windowStart
    )
      return;
    const feed = feedRef.current;
    const divider =
      feed?.querySelector<HTMLElement>(NEW_DIVIDER_SELECTOR) ?? null;
    if (feed === null || divider === null) return;
    alignedFor.current = unread;
    return alignInUpperThird(divider, feed);
  }, [feedRef, unread, dividerSeq, windowStart, mark, historyPending]);
}

const ThreadMessage: FC = () => {
  const role = useAuiState((s) => s.message.role);
  const isFeedPart = useAuiState((s) => feedKindOf(s) === 'part');
  const dividerSeq = useContext(NewDividerContext);
  const afterDivider = useAuiState(
    (s) => dividerSeq !== null && feedSeqOf(s.message.id) === dividerSeq,
  );

  const message = isFeedPart ? (
    <FeedPartMessage />
  ) : role === 'user' ? (
    <UserMessage />
  ) : (
    <AssistantMessage />
  );
  if (!afterDivider) return message;
  return (
    <>
      <NewDivider className={UPPER_THIRD_CLASS} />
      {message}
    </>
  );
};

const FOCUSABLE_SELECTOR =
  "a[href], button:not([disabled]), input:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex='-1']):not([disabled])";

const nextFocusable = (start: Element) => {
  for (
    let element = start.nextElementSibling;
    element;
    element = element.nextElementSibling
  ) {
    const target = element.matches(FOCUSABLE_SELECTOR)
      ? element
      : element.querySelector(FOCUSABLE_SELECTOR);
    if (target instanceof HTMLElement) return target;
  }
  return null;
};

const LOAD_EARLIER_SELECTOR = '[data-slot="aui_thread-load-earlier"]';

/**
 * MC-41 "Show earlier messages" (live-feed UXRD LF-01). A failed window shows MC-1 with "Retry" in its
 * place, focus on "Retry"; the retry asks the library again, so the button comes back with its loading caption.
 */
const ThreadLoadEarlier: FC = () => {
  const t = useTranslations('chat');
  const aui = useAui();
  const { announcer } = useShellServices();
  const loading = useAuiState((s) => s.thread.isLoadingEarlier);
  const failed =
    useFeedSelector((state) => state.earlierFailed, false) && !loading;
  const visible = useAuiState(
    (s) => s.thread.hasEarlier || s.thread.isLoadingEarlier,
  );
  const slotRef = useRef<HTMLDivElement>(null);
  const focusedRef = useRef<Element | null>(null);
  const retryRef = useRef<HTMLButtonElement>(null);
  const retriedRef = useRef(false);

  // The last page removes the button; a keyboard user on it continues from the
  // next control in tab order rather than from the document body.
  useLayoutEffect(() => {
    const focused = focusedRef.current;
    const slot = slotRef.current;
    if (visible || !focused || focused.isConnected || !slot) return;
    focusedRef.current = null;
    const active = document.activeElement;
    if (active && active !== document.body) return;
    // The focus moves to the first loaded entry without scrolling: the feed has just been held in place.
    nextFocusable(slot)?.focus({ preventScroll: true });
  }, [visible]);

  // UXRD §Accessibility: focus goes to "Retry" on a failure and back to the button while the retry loads.
  useLayoutEffect(() => {
    if (failed) {
      retryRef.current?.focus();
      return;
    }
    if (!loading || !retriedRef.current) return;
    retriedRef.current = false;
    slotRef.current?.querySelector<HTMLElement>(LOAD_EARLIER_SELECTOR)?.focus();
  }, [failed, loading]);

  useEffect(() => {
    if (loading) announcer.getState().announce('announce.loadingEarlier');
  }, [loading, announcer]);

  if (failed)
    return (
      <div
        ref={slotRef}
        role="status"
        data-slot="aui_thread-load-earlier-failed"
        className="text-muted-foreground mb-6 flex flex-wrap items-center justify-center gap-x-3 gap-y-2 self-center text-ui"
      >
        <span>{t('loadEarlierFailed')}</span>
        <Button
          ref={retryRef}
          variant="ghost"
          size="sm"
          onClick={() => {
            retriedRef.current = true;
            void aui.thread.loadEarlier();
          }}
        >
          {t('loadEarlierRetry')}
        </Button>
      </div>
    );

  return (
    <div
      ref={slotRef}
      className="contents"
      onFocus={(event) => {
        focusedRef.current = event.target;
      }}
    >
      {visible && (
        <ThreadPrimitive.LoadEarlier
          render={
            <Button
              variant="ghost"
              size="sm"
              data-slot="aui_thread-load-earlier"
              className="aui-thread-load-earlier text-muted-foreground mb-6 self-center"
            />
          }
        >
          <span className={cn(loading && 'shimmer')}>
            {loading ? t('loadingEarlier') : t('loadEarlier')}
          </span>
        </ThreadPrimitive.LoadEarlier>
      )}
    </div>
  );
};

/**
 * TH-09: a 32 px button with radius md over the composer; it rises 8 px and fades in over 200 ms when the feed
 * leaves its end (the primitive disables it at the end).
 */
const ThreadScrollToBottom: FC = () => {
  const t = useTranslations('chat');
  return (
    <ThreadPrimitive.ScrollToBottom
      render={
        <TooltipIconButton
          tooltip={t('scrollToBottom')}
          variant="outline"
          className="bg-background absolute -top-12 z-10 size-8 self-center p-0 transition-[opacity,translate,visibility,background-color] duration-(--duration-normal) ease-(--ease-out) disabled:invisible disabled:translate-y-2 disabled:opacity-0 touch:size-10"
        />
      }
    >
      <ArrowDownIcon />
    </ThreadPrimitive.ScrollToBottom>
  );
};

// TH-03: one column below 640 px, a 2×2 grid from 640 px; the tiles cascade in 40 ms apart.
const ThreadSuggestions: FC = () => {
  const t = useTranslations('chat');
  return (
    <div
      role="group"
      aria-label={t('suggestions')}
      className="grid w-full grid-cols-1 gap-2 sm:grid-cols-2 [&>*:nth-child(2)]:[animation-delay:40ms] [&>*:nth-child(3)]:[animation-delay:80ms] [&>*:nth-child(4)]:[animation-delay:120ms]"
    >
      <ThreadPrimitive.Suggestions>
        {() => <ThreadSuggestionItem />}
      </ThreadPrimitive.Suggestions>
    </div>
  );
};

const ThreadSuggestionItem: FC = () => {
  return (
    <SuggestionPrimitive.Trigger
      send
      render={
        <button
          type="button"
          className="bg-background hover:bg-state-hover fade-in slide-in-from-bottom-2 animate-in fill-mode-both control-transition flex min-h-12 w-full flex-col justify-center rounded-lg border px-3 py-2.5 text-start animation-duration-300"
        />
      }
    >
      <SuggestionPrimitive.Title className="text-foreground text-ui font-medium" />{' '}
      <SuggestionPrimitive.Description className="text-muted-foreground text-caption empty:hidden" />
    </SuggestionPrimitive.Trigger>
  );
};
