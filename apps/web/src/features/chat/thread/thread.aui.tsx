'use client';

import {
  ComposerFileLines,
  ComposerFileRow,
  FILE_LINE_CLASS,
  useAttachFiles,
  type AttachAction,
} from '@/features/chat/thread/composer-file-row';
import { FileDropZone } from '@/features/chat/thread/file-drop-zone';
import {
  useAgentMention,
  type AgentMention,
} from '@/features/chat/thread/agent-mention';
import { ComposerActions } from '@/features/chat/thread/composer-actions';
import { ModelPicker } from '@/features/chat/thread/model-picker';
import { PlanToggle, usePlanMode } from '@/features/chat/thread/plan-toggle';
import { TrainerFooter } from '@/features/chat/thread/trainer-footer';
import {
  TEST_RUN_ICON,
  TestRunNote,
  TestRunSubmit,
  useTestRunStart,
  type TestRunStart,
} from '@/features/chat/thread/test-run-start';
import { File, getFileHref } from '@/features/chat/content/file';
import { ThreadFollowupSuggestions } from '@/features/chat/thread/follow-up-suggestions.aui';
import { Image as MessageImage } from '@/features/chat/content/image';
import {
  VisualizationPlaceContext,
  visualizationLanguages,
  type OpenVisualization,
} from '@/features/chat/inline-vis/inline-visualization';
import { MarkdownText } from '@/features/chat/content/markdown-text';
import { ReplyErrorBlock } from '@/features/chat/thread/reply-error';
import {
  Reasoning,
  ReasoningContent,
  ReasoningRoot,
  ReasoningText,
  ReasoningTrigger,
} from '@/features/chat/thread/reasoning.aui';
import {
  alignInUpperThird,
  SEARCH_MARK_CLASS,
  SEARCH_MARK_USER_BUBBLE_CLASS,
  SearchMarkProvider,
  UPPER_THIRD_CLASS,
  useFeedSearchMark,
  useMessageMarkProps,
  useOpenOnMark,
  type SearchMark,
} from '@/features/search/search-target';
import { ToolFallback } from '@/features/chat/thread/tool-fallback.aui';
import {
  ToolGroupContent,
  ToolGroupRoot,
  ToolGroupTrigger,
} from '@/features/chat/thread/tool-group.aui';
import { NewDivider } from '@/features/chat/cards/event-line';
import { InterruptButton } from '@/features/chat/cards/interrupt-button';
import { AgentsStrip } from '@/features/chat/cards/agents-strip';
import { NestedFeedContext } from '@/features/chat/cards/run-card';
import { QueueTray } from '@/features/chat/cards/queue-tray';
import { DelayedTray } from '@/features/chat/cards/delayed-tray';
import {
  ConnectReturnProvider,
  useChatConnectReturn,
} from '@/features/chat/cards/connect-card';
import {
  useWaitingStack,
  WaitingStack,
} from '@/features/chat/cards/waiting-stack';
import { useIsMobile } from '@/hooks/use-mobile';
import { FEED_PART_COMPONENTS } from '@/features/chat/feed/feed-widgets';
import { sourceOfKey, viewSourceKeyOf } from '@/features/chat/feed/feed-store';
import { Chip, RecordLabel } from '@/features/library/record-label';
import { TooltipIconButton } from '@/components/tooltip-icon-button';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { selectMainItem } from '@/features/shell/main-thread';
import { useShellServices } from '@/features/shell/shell-actions';
import {
  useFeed,
  useFeedSelector,
  useOpenTab,
} from '@/features/chat/feed/feed-context';
import { useSeenMark } from '@/features/chat/feed/use-seen-mark';
import { useFeedRuntime } from '@/features/chat/feed/use-feed-runtime';
import {
  canInterrupt,
  feedSeqOf,
  feedThreadIdOf,
  isOwnTextMessage,
  newDividerSeq,
  stripAgents,
  trayEntries,
  waitingDecisions,
  windowStartOf,
  type UnreadRange,
  type OptimisticEntry,
} from '@/features/chat/feed/to-feed';
import { useTranslations } from 'next-intl';
import { describeLibraryError } from '@/features/library/library-errors';
import { focusShellTarget, type FocusTarget } from '@/lib/focus';
import { recordPath, schedulePath } from '@/lib/shell-route';
import { ShellLink } from '@/components/shell-link';
import type { ChatTranslator } from '@/i18n/catalog';
import {
  NEW_THREAD_TARGET,
  type ComposerFile,
  type Pill,
  type SeedChip,
  type SeedTarget,
} from '@/features/chat/composer-seed';
import {
  FieldPill,
  MessagePills,
  mentionKey,
  useMessageMentions,
} from '@/features/chat/thread/mention-pill';
import type { SendFailure } from '@/features/shell/shell-status-store';
import { followUpload } from '@/features/chat/composer-files';
import { cn } from '@/lib/utils';
import {
  ChipRecordSchema,
  ScheduleMarkSchema,
  type ChipRecord,
  type DelayedMessage,
  type FileSummary,
  type ScheduleMark,
} from '@overture-os/contracts';
import {
  MessageFiles,
  useMessageFiles,
} from '@/features/chat/conversation-file';
import { useStore } from 'zustand';
import {
  ActionBarPrimitive,
  AssistantRuntimeProvider,
  AuiIf,
  type AssistantState,
  ComposerPrimitive,
  groupPartByType,
  MessagePrimitive,
  SuggestionPrimitive,
  ThreadPrimitive,
  type FileMessagePartComponent,
  type TextMessagePartComponent,
  type ToolCallMessagePartComponent,
  useAui,
  useAuiState,
  useThreadViewport,
} from '@assistant-ui/react';
import {
  ArrowDownIcon,
  AudioLinesIcon,
  CheckIcon,
  CornerDownLeftIcon,
  ClockIcon,
  CopyIcon,
  MicIcon,
  PhoneIcon,
  SquareIcon,
  PlayIcon,
  ThumbsDownIcon,
  ThumbsUpIcon,
} from 'lucide-react';
import {
  createContext,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  type ComponentType,
  type FC,
  type FormEvent,
  type PropsWithChildren,
  type ReactNode,
  type RefObject,
} from 'react';
import { PageFade, pageColumn, useScrolled } from '@/components/page-container';
import { ShellWelcome } from '@/features/shell/shell-welcome';
import { MESSAGE_ACTIONS_CLASS } from './message-action';
import {
  answerSeqProps,
  MESSAGE_TEXT_PROPS,
  QuoteInComposer,
  SELECTION_HOST_CLASS,
  SelectionActions,
  SelectionActionsPlace,
  type SelectionAction,
} from './selection-actions';
import { quotePieces } from '@/features/chat/quote';
import { COMPOSER_ICON_BUTTON, COMPOSER_SEND_BUTTON } from './composer-classes';

export type ThreadGroupPart = MessagePrimitive.GroupedParts.GroupPart;

const DefaultToolGroup: FC<PropsWithChildren<{ group: ThreadGroupPart }>> = ({
  group,
  children,
}) => {
  // The calls of the group, so a search target among them opens it (KD-7).
  const callIds = useAuiState((s) =>
    group.indices
      .map((index) => {
        const part = s.message.parts[index];
        return part?.type === 'tool-call' ? part.toolCallId : '';
      })
      .join('\n'),
  );
  const [open, setOpen] = useOpenOnMark(
    (mark) => mark.callId !== null && callIds.split('\n').includes(mark.callId),
  );

  return (
    <ToolGroupRoot
      open={open || group.counts.requiresAction > 0}
      onOpenChange={setOpen}
    >
      <ToolGroupTrigger
        count={group.indices.length}
        active={group.status.type === 'running'}
      />
      <ToolGroupContent>{children}</ToolGroupContent>
    </ToolGroupRoot>
  );
};

const shouldShowComposerResume = (s: AssistantState) =>
  !!s.thread.canResume && s.composer.type === 'thread' && s.composer.isEmpty;

const reasoningDuration = (timing: ThreadGroupPart['timing']) =>
  timing?.completedAt === undefined
    ? undefined
    : Math.round((timing.completedAt - timing.startedAt) / 1000);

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
 * ("Ask aside", composer-context SQ-01); with it, the feed's answers a side chat can be cut after carry their `seq`.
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

const messageGroupBy = groupPartByType({
  reasoning: ['group-chainOfThought', 'group-reasoning'],
  'tool-call': ['group-chainOfThought', 'group-tool'],
  'standalone-tool-call': [],
});

type ThreadGroupKey =
  'group-chainOfThought' | 'group-reasoning' | 'group-tool' | 'group-task';

const TASK_GROUP_PATH: readonly ThreadGroupKey[] = [
  'group-chainOfThought',
  'group-task',
];

const taskAwareGroupBy = (
  part: Parameters<typeof messageGroupBy>[0],
  context?: Parameters<typeof messageGroupBy>[1],
): readonly ThreadGroupKey[] => {
  const path = messageGroupBy(part, context);
  return part.type === 'tool-call' &&
    part.messages !== undefined &&
    path.length > 0 &&
    !context?.toolUIs?.[part.toolName]?.length
    ? TASK_GROUP_PATH
    : path;
};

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
  /**
   * Without `seedTarget`: the `composerSeed` target whose template text the composer takes once — no «+» and no chip
   * (the side chat's quote, improvements UXRD IM-05).
   */
  textTarget?: SeedTarget | undefined;
  /** The composer's focus target: 'composer' by default, the side chat's own field beside the main one. */
  focusTarget?: ComposerFocusTarget | undefined;
};

type ComposerFocusTarget = Extract<FocusTarget, 'composer' | 'aside-composer'>;

const EMPTY_COMPONENTS: ThreadComponents = {};

const ThreadComponentsContext =
  createContext<ThreadComponents>(EMPTY_COMPONENTS);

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
      <Skeleton className="ml-auto h-9 w-2/5 rounded-xl" />
      <div className="flex flex-col gap-y-2">
        <Skeleton className="h-4 w-11/12" />
        <Skeleton className="h-4 w-4/5" />
        <Skeleton className="h-4 w-3/5" />
      </div>
      <Skeleton className="ml-auto h-9 w-1/3 rounded-xl" />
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
  textTarget,
  focusTarget = 'composer',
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
          textTarget={textTarget}
          focusTarget={focusTarget}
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
  textTarget: SeedTarget | undefined;
  focusTarget: ComposerFocusTarget;
}> = ({
  isEmpty,
  historyPending,
  placeholder,
  seedTarget,
  textTarget,
  focusTarget,
}) => {
  const {
    Welcome = ShellWelcome,
    DeletedNotice,
    ArchivedNotice,
    FeedHeader,
    Feed,
  } = useContext(ThreadComponentsContext);
  const training = useFeedSelector(
    (state) => state.view?.training ?? null,
    null,
  );
  const t = useTranslations('chat');
  const feedRef = useRef<HTMLDivElement>(null);
  const { scrolled, onScroll } = useScrolled();
  const mark = useFeedSearchMark(feedRef, historyPending);
  const { apiClient } = useShellServices();
  const unread = useSeenMark(useFeed(), apiClient);
  // conversation-files CF-03: the column takes files where a composer with tiles stands — the seeded one, or a
  // trainer's while it takes a message (trainer-continue TN-01).
  const attach = useAttachFiles(seedTarget);
  const trainer = training?.isRoot === true ? training : null;
  const takesFiles =
    !DeletedNotice &&
    (training === null || (trainer !== null && trainer.closedReason === null));
  // trainer-continue KD-2: MC-1 in a training; in a test run by whether its agent exists yet (create-and-test MC-4).
  const trainerPlaceholder =
    trainer?.run == null
      ? t('training.placeholder')
      : t(
          trainer.run.agent === null
            ? 'testRun.placeholderDialog'
            : 'testRun.placeholderResult',
        );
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

  return (
    <SearchMarkProvider value={mark}>
      <NewDividerContext.Provider value={dividerSeq}>
        <FileDropZone attach={takesFiles ? attach : null}>
          <ThreadPrimitive.Root className="bg-background @container relative flex h-full flex-col">
            {/* KD-5: the viewport owns the feed's scrolling, so the feed takes the page column's fade and class. */}
            <PageFade visible={scrolled} />
            <ThreadPrimitive.Viewport
              onScroll={onScroll}
              turnAnchor="top"
              // Off by default with a top anchor: a card appended after the turn (a plan, a decision) is scrolled into view
              // unless the person has scrolled up; during a run the anchor still holds.
              autoScroll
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
                  <div data-slot="aui_feed-replacement" className="mb-6 px-2">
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
                      className="mb-4 flex flex-col gap-y-2 empty:hidden"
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
                  {!historyPending && <ThreadFollowupSuggestions />}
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
                          // trainer-continue TN-06: the side chat's field shows and changes its branch's model.
                          picker={
                            textTarget === undefined ? undefined : (
                              <ModelPicker target={textTarget} />
                            )
                          }
                          textTarget={textTarget}
                          savedTarget={textTarget}
                          focusTarget={focusTarget}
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
                      condition={(s) => isNewChatView(s) && s.composer.isEmpty}
                    >
                      <ThreadSuggestions />
                    </AuiIf>
                  )}
                </ThreadPrimitive.ViewportFooter>
              </div>
            </ThreadPrimitive.Viewport>
            {/* KD-3: the variant "Main conversation" stands only where the seeded composer takes the quote. */}
            {seedTarget !== undefined &&
              !DeletedNotice &&
              training === null && (
                <SelectionActions
                  root={feedRef}
                  Actions={MainConversationActions}
                />
              )}
          </ThreadPrimitive.Root>
        </FileDropZone>
      </NewDividerContext.Provider>
    </SearchMarkProvider>
  );
};

/** The variant "Main conversation" (composer-context SQ-01): "Quote in message", then the screen's own button. */
const MainConversationActions: SelectionAction = (props) => {
  const { SelectionAction: Extra } = useContext(ThreadComponentsContext);
  return (
    <>
      <QuoteInComposer {...props} />
      {Extra !== undefined && <Extra {...props} />}
    </>
  );
};

/** The task message is left out of the feed (a deep agent's nested feed). */
const TaskHiddenContext = createContext(false);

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
    <AssistantRuntimeProvider runtime={runtime}>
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
    </AssistantRuntimeProvider>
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
  const { AssistantMessage: AssistantMessageComponent = AssistantMessage } =
    useContext(ThreadComponentsContext);
  const role = useAuiState((s) => s.message.role);
  const isSpoken = useAuiState((s) => s.message.metadata.modality === 'voice');
  const isFeedPart = useAuiState((s) => feedKindOf(s) === 'part');
  const dividerSeq = useContext(NewDividerContext);
  const afterDivider = useAuiState(
    (s) => dividerSeq !== null && feedSeqOf(s.message.id) === dividerSeq,
  );

  const message = isSpoken ? (
    <SpokenMessage />
  ) : isFeedPart ? (
    <FeedPartMessage />
  ) : role === 'user' ? (
    <UserMessage />
  ) : (
    <AssistantMessageComponent />
  );
  if (!afterDivider) return message;
  return (
    <>
      <NewDivider className={UPPER_THIRD_CLASS} />
      {message}
    </>
  );
};

/** `FeedMessageMeta.kind` of a feed message (features/chat/feed/to-feed.ts); undefined for any other runtime. */
const feedKindOf = (s: AssistantState): unknown =>
  s.message.metadata.custom['kind'];

/**
 * MC-9, MC-10 (the task captions — custom-agents MC-21): the caption above a message or an answer. On a conversation the task is the first
 * message with no caption, an employee's message never has one; a message the employee did not write
 * names its source, and on an agent page the answer that ended a turn is "Report" (AV-04).
 */
function sourceCaption(
  t: ChatTranslator,
  custom: Record<string, unknown>,
  onAgentPage: boolean,
): string | null {
  switch (custom['kind']) {
    case 'task':
      return onAgentPage ? t('caption.assignment') : null;
    case 'parent': {
      if (custom['fromConversation'] === true) return t('caption.fromChat');
      const sender = custom['senderDescription'];
      // The feed knows the sender's description only for an agent's parent; MC-10 has no other wording.
      return typeof sender === 'string'
        ? t('caption.fromAgent', { sender })
        : t('caption.fromAgentUnnamed');
    }
    case 'answer':
      return custom['report'] === true ? t('caption.report') : null;
    default:
      return null;
  }
}

const useSourceCaption = (): string | null => {
  const t = useTranslations('chat');
  const onAgentPage = useFeedSelector(
    (state) => state.view?.kind === 'agent',
    false,
  );
  return useAuiState((s) =>
    sourceCaption(t, s.message.metadata.custom, onAgentPage),
  );
};

const SourceCaption: FC<{ text: string; className?: string }> = ({
  text,
  className,
}) => (
  <p
    data-slot="aui_message-source"
    className={cn(
      'text-muted-foreground text-xs leading-4 font-medium',
      className,
    )}
  >
    {text}
  </p>
);

/** SH-07: "On the schedule “{name}”" with the clock, the name a link to the schedule; "· manual run" for "Run now". */
const ScheduleCaption: FC<{ mark: ScheduleMark; className?: string }> = ({
  mark,
  className,
}) => {
  const t = useTranslations('chat');
  return (
    <p
      data-slot="aui_message-source"
      className={cn(
        'text-muted-foreground flex items-center gap-1 text-xs leading-4 font-medium',
        className,
      )}
    >
      <ClockIcon aria-hidden className="size-3.5 shrink-0" />
      <span>
        {t.rich(mark.manual ? 'caption.scheduleManual' : 'caption.schedule', {
          name: mark.name,
          link: (chunks) => (
            <ShellLink
              href={schedulePath(mark.scheduleId)}
              className="hover:text-foreground underline underline-offset-2"
            >
              {chunks}
            </ShellLink>
          ),
        })}
      </span>
    </p>
  );
};

/**
 * A card, a report or an event line of the feed: across the column, 8 px from its neighbours like any feed row (TH-01);
 * a report and the document it names stand as two cards in a row.
 */
const FeedPartMessage: FC = () => {
  const markProps = useMessageMarkProps();
  return (
    <MessagePrimitive.Root
      data-slot="aui_feed-part"
      {...markProps}
      className={cn('relative flex flex-col gap-2', SEARCH_MARK_CLASS)}
    >
      <MessagePrimitive.Parts components={FEED_PART_COMPONENTS} />
    </MessagePrimitive.Root>
  );
};

type VoiceRunPosition = 'single' | 'start' | 'middle' | 'end';

const useVoiceRunPosition = (): VoiceRunPosition =>
  useAuiState((s) => {
    const before =
      s.thread.messages[s.message.index - 1]?.metadata.modality === 'voice';
    const after =
      s.thread.messages[s.message.index + 1]?.metadata.modality === 'voice';
    if (before) return after ? 'middle' : 'end';
    return after ? 'start' : 'single';
  });

const SpokenText: TextMessagePartComponent = ({ text }) => (
  <p className="aui-spoken-message-text m-0">{text}</p>
);

const SpokenMessage: FC = () => {
  const t = useTranslations('chat');
  const role = useAuiState((s) => s.message.role);
  const position = useVoiceRunPosition();
  const isSpeaking = useAuiState(
    (s) =>
      s.message.role === 'assistant' && s.message.status?.type === 'running',
  );
  const opensExchange = position === 'start' || position === 'single';
  const markProps = useMessageMarkProps();

  return (
    <MessagePrimitive.Root
      data-slot="aui_spoken-message-root"
      data-role={role}
      data-voice-run={position}
      {...markProps}
      className={cn(
        'aui-spoken-message bg-muted/40 mx-2 px-3 py-1.5 [contain-intrinsic-size:auto_48px] [content-visibility:auto]',
        SEARCH_MARK_CLASS,
        position === 'single' && 'rounded-xl py-2',
        position === 'start' && 'rounded-t-xl pt-2',
        position === 'middle' && '-mt-6',
        position === 'end' && '-mt-6 rounded-b-xl pb-2',
      )}
    >
      {opensExchange && (
        <div
          data-slot="aui_spoken-exchange-header"
          className="text-muted-foreground mb-1.5 flex items-center gap-1.5 text-xs"
        >
          <PhoneIcon className="size-3" aria-hidden />
          <span>{t('voice.header')}</span>
        </div>
      )}
      <div
        data-slot="aui_spoken-message-content"
        className="text-foreground flex items-start gap-2 text-sm leading-relaxed"
      >
        <span className="text-muted-foreground mt-1 shrink-0" aria-hidden>
          {role === 'user' ? (
            <MicIcon className="size-3.5" />
          ) : (
            <AudioLinesIcon className="size-3.5" />
          )}
        </span>
        <span className="sr-only">
          {role === 'user' ? t('voice.userSaid') : t('voice.assistantSaid')}
        </span>
        <div className="min-w-0 flex-1 wrap-break-word">
          <MessagePrimitive.Parts components={{ Text: SpokenText }} />
          {isSpeaking && (
            <span
              data-slot="aui_spoken-message-indicator"
              role="status"
              className="text-muted-foreground ms-1 animate-pulse font-sans"
              aria-label={t('voice.speaking')}
            >
              ●
            </span>
          )}
        </div>
        <SpokenActionBar />
      </div>
    </MessagePrimitive.Root>
  );
};

const SpokenActionBar: FC = () => {
  const t = useTranslations('chat');
  return (
    <ActionBarPrimitive.Root
      hideWhenRunning
      autohide="always"
      className="aui-spoken-action-bar text-muted-foreground flex shrink-0 gap-1"
    >
      <ActionBarPrimitive.Copy
        render={<TooltipIconButton tooltip={t('copy')} className="size-6" />}
      >
        <AuiIf condition={(s) => s.message.isCopied}>
          <CheckIcon className="animate-in zoom-in-50 fade-in duration-200 ease-out" />
        </AuiIf>
        <AuiIf condition={(s) => !s.message.isCopied}>
          <CopyIcon className="animate-in zoom-in-75 fade-in duration-150" />
        </AuiIf>
      </ActionBarPrimitive.Copy>
    </ActionBarPrimitive.Root>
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
        className="text-muted-foreground mb-6 flex flex-wrap items-center justify-center gap-x-3 gap-y-2 self-center text-sm"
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
      <SuggestionPrimitive.Title className="text-foreground text-sm font-medium" />{' '}
      <SuggestionPrimitive.Description className="text-muted-foreground text-xs empty:hidden" />
    </SuggestionPrimitive.Trigger>
  );
};

/** Failures whose text went back to the field: a remounted composer does not paste it again. */
const returnedFailures = new WeakSet<object>();

/**
 * KD-4: the message did not go — the field gets its text back (the library cleared it before sending) and its tiles
 * as their uploads left them, still following them (conversation-files KD-1, KD-3); the failure line stands under it
 * until the next send: MC-16 for a library refusal (custom-agents Flow 2), MC-27 otherwise. A failed upload has no
 * line of its own: the failed tile's MC-4 line stands under the field. Text typed meanwhile stays after it.
 * `newThreadFailure` — the failure of a new conversation's first message: that conversation was removed,
 * so the composer without a feed shows it.
 */
const useSendFailure = (
  newThreadFailure: SendFailure | null,
  target: SeedTarget | undefined,
): ReactNode => {
  const aui = useAui();
  const { composerSeed } = useShellServices();
  const t = useTranslations('errors');
  const tChat = useTranslations('chat');
  const failure = useFeedSelector(
    (state) => state.sendFailure,
    newThreadFailure,
  );

  useEffect(() => {
    if (failure === null || returnedFailures.has(failure)) return;
    returnedFailures.add(failure);
    const typed = aui.composer.getState().text;
    // A message of files alone had no text: the field gets no empty line before what was typed.
    aui.composer.setText(
      [failure.text, typed].filter((part) => part !== '').join('\n'),
    );
    if (target === undefined || failure.files.length === 0) return;
    composerSeed.addFiles(target, failure.files);
    for (const tile of failure.files)
      if (tile.status === 'uploading') followUpload(composerSeed, target, tile);
  }, [aui, composerSeed, failure, target]);

  if (failure === null || failure.uploadFailed) return null;
  // UXRD MC-27 when the library has no text for the cause.
  return (
    describeLibraryError(t, failure.cause, failure.context)?.text ??
    tChat('sendFailed')
  );
};

const NO_FILES: readonly ComposerFile[] = [];
const NO_PILLS: readonly Pill[] = [];

/** Chips already announced (MC-19): a remounted composer, or the chip following a new conversation, stays quiet. */
const announcedChips = new WeakSet<SeedChip>();

/**
 * custom-agents KD-5, CH-01: the composer of a conversation takes its target's template text once and
 * shows its chip until an accepted send, «✕» or a new chip; a new chip is announced (MC-19) and puts
 * its hint in the field (MC-20). Focus is put in the field by whoever put the seed (`useInChat`).
 */
const SeededComposer: FC<{
  sendBlocked: boolean;
  placeholder: string;
  target: SeedTarget;
}> = ({ sendBlocked, placeholder, target }) => {
  const t = useTranslations('chat');
  const { composerSeed, announcer, status } = useShellServices();
  const newThreadFailure = useStore(
    status,
    (state) => state.newThreadSendFailure,
  );
  const chip = useStore(
    composerSeed,
    (state) => state.chips.get(target) ?? null,
  );
  const files = useStore(
    composerSeed,
    (state) => state.files.get(target) ?? NO_FILES,
  );
  const pills = useStore(
    composerSeed,
    (state) => state.pills.get(target) ?? NO_PILLS,
  );
  const action = chip !== null && 'action' in chip ? chip : null;
  const record = chip === null || 'action' in chip ? null : chip;
  const testRun = useTestRunStart(target, action);
  const attach = useAttachFiles(target);
  const mention = useAgentMention(target);
  // The target follows the URL at once, the runtime's field follows it later: on a reload or a switch the field still
  // shown is the placeholder's or the previous conversation's. Only the target's own field is saved and restored.
  const fieldOwner = useAuiState(
    (s) => selectMainItem(s)?.remoteId ?? NEW_THREAD_TARGET,
  );
  // turn-context KD-2: the action chip's message goes to the trainer, so plan mode does not apply to it.
  const plan = usePlanMode(target) && action === null;
  useEffect(() => {
    if (
      chip === null ||
      announcedChips.has(chip) ||
      composerSeed.isSavedChip(chip)
    )
      return;
    announcedChips.add(chip);
    const { announce } = announcer.getState();
    if ('action' in chip) announce('announce.testRunInComposer');
    else
      announce('announce.chipInComposer', {
        kind: chip.kind,
        name: chip.name,
      });
  }, [announcer, chip, composerSeed]);

  const removeChip = (): void => {
    composerSeed.clear(target);
    // The live region must not keep announcing a chip that is gone.
    announcer.setState({ queue: [] });
    focusShellTarget('composer');
  };
  const removePill = (pill: Pill): void => {
    composerSeed.removePill(target, pill.ref);
    focusShellTarget('composer');
  };
  // MN-02: Backspace in the empty field removes the last pill, and the chip once no pill is left.
  const lastPill = pills.at(-1);
  const removeLast =
    lastPill !== undefined
      ? () => removePill(lastPill)
      : chip === null
        ? undefined
        : removeChip;

  return (
    <Composer
      sendBlocked={sendBlocked}
      placeholder={
        action !== null
          ? t(
              target === NEW_THREAD_TARGET
                ? 'composer.testRun.placeholderNew'
                : 'composer.testRun.placeholderThread',
            )
          : plan
            ? t('composer.plan.placeholder')
            : record === null
              ? placeholder
              : t('chipPlaceholder', { kind: record.kind, name: record.name })
      }
      newThreadFailure={newThreadFailure}
      textTarget={target}
      savedTarget={fieldOwner === target ? target : undefined}
      actions={
        <>
          <ComposerActions target={target} />
          {action === null && <PlanToggle target={target} />}
        </>
      }
      picker={<ModelPicker target={target} />}
      mention={mention}
      chip={
        chip === null && pills.length === 0 ? null : (
          <>
            {action !== null ? (
              <Chip
                icon={TEST_RUN_ICON}
                name={t('composer.testRun.name')}
                onRemove={removeChip}
              />
            ) : (
              record !== null && (
                <RecordLabel
                  chip={record}
                  variant="chip"
                  onRemove={removeChip}
                />
              )
            )}
            {pills.map((pill) => (
              <FieldPill
                key={mentionKey(pill.ref)}
                pill={pill}
                onRemove={() => removePill(pill)}
              />
            ))}
          </>
        )
      }
      onEmptyBackspace={removeLast}
      testRun={action === null ? null : testRun}
      files={files}
      fileRow={
        <ComposerFileRow target={target} files={files} className="order-2" />
      }
      fileLines={<ComposerFileLines target={target} files={files} />}
      onAttach={attach}
    />
  );
};

/**
 * The composer of a trainer's conversation (trainer-continue KD-2, TN-01): the message goes to the trainer with its
 * files, as in the main chat — tiles, «+» with «Attach files», paste and drop — and the model picker; without a chip,
 * plan mode or the `@` list.
 */
const TrainerComposer: FC<{
  sendBlocked: boolean;
  placeholder: string;
  target: SeedTarget;
}> = ({ sendBlocked, placeholder, target }) => {
  const { composerSeed } = useShellServices();
  const files = useStore(
    composerSeed,
    (state) => state.files.get(target) ?? NO_FILES,
  );
  const attach = useAttachFiles(target);
  return (
    <Composer
      sendBlocked={sendBlocked}
      placeholder={placeholder}
      chip={null}
      actions={<ComposerActions target={target} />}
      picker={<ModelPicker target={target} />}
      files={files}
      fileRow={
        <ComposerFileRow target={target} files={files} className="order-2" />
      }
      fileLines={<ComposerFileLines target={target} files={files} />}
      onAttach={attach}
    />
  );
};

/** The composer takes its target's template text once, when it appears (custom-agents KD-5). */
function useSeedText(target: SeedTarget | undefined): void {
  const aui = useAui();
  const { composerSeed } = useShellServices();
  const textWaiting = useStore(
    composerSeed,
    (state) => target !== undefined && state.texts.has(target),
  );
  useEffect(() => {
    if (!textWaiting || target === undefined) return;
    const text = composerSeed.takeText(target);
    if (text !== null) aui.composer.setText(text);
  }, [aui, composerSeed, target, textWaiting]);
}

/**
 * composer-context KD-1: the field of `target` is saved after every change and, once the employee is read, opens with
 * its saved content — the text only into an empty field; the caret lands after it as the value is set.
 */
function useSavedField(target: SeedTarget | undefined): void {
  const aui = useAui();
  const { composerSeed, currentUser } = useShellServices();
  const known = useStore(currentUser, (state) => state.user !== null);
  const text = useAuiState((s) => s.composer.text);
  const openedRef = useRef<SeedTarget | null>(null);
  useEffect(() => {
    if (!known || target === undefined) return;
    openedRef.current = target;
    const saved = composerSeed.open(target);
    if (saved !== null && aui.composer.getState().text === '')
      aui.composer.setText(saved);
  }, [aui, composerSeed, known, target]);
  // Runs after the open above: it reads the field as the open left it, not the text this render saw.
  useEffect(() => {
    if (target === undefined || openedRef.current !== target) return;
    composerSeed.type(target, aui.composer.getState().text);
  }, [aui, composerSeed, target, text]);
}

type FieldMessage = {
  readonly content: readonly {
    readonly type: string;
    readonly text?: string;
  }[];
  readonly metadata: { readonly custom: Record<string, unknown> };
};

/** The text of the last message the arrow up takes from the loaded window (composer-context KD-6); null — none. */
function lastOwnText(
  messages: readonly FieldMessage[],
  trackerTask: boolean,
): string | null {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index];
    if (message === undefined) continue;
    const text = message.content
      .map((part) => (part.type === 'text' ? (part.text ?? '') : ''))
      .join('');
    if (
      isOwnTextMessage({ text, custom: message.metadata.custom }, trackerTask)
    )
      return text;
  }
  return null;
}

/**
 * The area above the composer (message-queue.md, «Область над композером»; feed-widgets FW-07): a conversation's block
 * «Scheduled» (composer-context LT-02), its strip "Conversation agents" (improvements IM-11), the queue tray (CV-04)
 * and the waiting stack, 8 px apart and together within the height rule — half of the main area from 768 px, 40 % of the visible height below; nothing without a feed.
 */
const FeedTray: FC = () => (useFeed() === null ? null : <FeedTrayArea />);

const NO_OPTIMISTIC: readonly OptimisticEntry[] = [];
const NO_DELAYED: readonly DelayedMessage[] = [];

const FeedTrayArea: FC = () => {
  const area = useRef<HTMLDivElement>(null);
  const view = useFeedSelector((state) => state.view, null);
  const optimistic = useFeedSelector(
    (state) => state.optimistic,
    NO_OPTIMISTIC,
  );
  const agents = useMemo(() => stripAgents(view), [view]);
  const tray = useMemo(() => trayEntries(view, optimistic), [view, optimistic]);
  const decisions = useMemo(() => waitingDecisions(view), [view]);
  const stack = useWaitingStack(decisions, area);
  const connectFailed = useChatConnectReturn();
  const mobile = useIsMobile();
  const earliest = decisions[0]?.decisionId;
  const delayed = view?.kind === 'thread' ? view.delayed : NO_DELAYED;
  return (
    <div
      ref={area}
      className="flex max-h-[40dvh] min-h-0 flex-col gap-2 empty:hidden md:max-h-[50dvh]"
    >
      <DelayedTray delayed={delayed} folded={mobile && decisions.length > 0} />
      <AgentsStrip agents={agents} onOpenDecision={stack.reveal} />
      <QueueTray
        tray={tray}
        folded={mobile && decisions.length > 0}
        onToRequest={
          earliest === undefined ? null : () => stack.reveal(earliest)
        }
      />
      <ConnectReturnProvider value={connectFailed}>
        <WaitingStack view={view} stack={stack} />
      </ConnectReturnProvider>
    </div>
  );
};

/**
 * Self-learning TR-01, MC-10: a past-task replay of a training, or a test run's, takes no message
 * (trainer-continue KD-1); the trainer's own conversation has `TrainerFooter`.
 */
const TrainingLine: FC<{ testRun: boolean }> = ({ testRun }) => {
  const t = useTranslations('chat.training');
  return (
    <p className="text-muted-foreground flex min-h-9 items-center px-2 text-sm leading-5">
      {t(testRun ? 'testRunReadOnly' : 'readOnly')}
    </p>
  );
};

const Composer: FC<{
  sendBlocked: boolean;
  placeholder: string;
  chip: ReactNode;
  /** The start of the action row: «+» where a chip is supported. */
  actions?: ReactNode;
  /** The start of the row's right group: the model picker, where the employee writes (trainer-continue KD-4). */
  picker?: ReactNode;
  /** The `@` list of agents (improvements IM-12): where «+» is; elsewhere `@` is a plain character. */
  mention?: AgentMention;
  newThreadFailure?: SendFailure | null;
  /** Backspace in the empty field removes the last pill, else the chip (UXRD KD-2, composer-context MN-02); none without either. */
  onEmptyBackspace?: () => void;
  /** The action chip stands: the form starts a test run instead of sending a message. */
  testRun?: TestRunStart | null;
  /** The composer's tiles (conversation-files KD-1): the seeded composer's and a test run's. */
  files?: readonly ComposerFile[];
  /** The row of tiles, under the chip and above the text (CF-04). */
  fileRow?: ReactNode;
  /** The refusal and failed-upload lines under the field (CF-05). */
  fileLines?: ReactNode;
  /** «Attach» for a paste without text (CF-02); without it a pasted file adds nothing. */
  onAttach?: AttachAction | null;
  /** The `composerSeed` target whose template text the field takes once. */
  textTarget?: SeedTarget | undefined;
  /**
   * The target whose field is saved and restored (composer-context KD-1); `undefined` while the field shown is not yet
   * that target's own.
   */
  savedTarget?: SeedTarget | undefined;
  focusTarget?: ComposerFocusTarget;
}> = ({
  sendBlocked,
  placeholder,
  chip,
  actions,
  picker,
  mention,
  newThreadFailure = null,
  onEmptyBackspace,
  testRun = null,
  files = NO_FILES,
  fileRow = null,
  fileLines = null,
  onAttach = null,
  textTarget,
  savedTarget,
  focusTarget = 'composer',
}) => {
  const aui = useAui();
  const t = useTranslations('chat');
  // Before the seed text: a template text still waiting decides that the saved one is not taken.
  useSavedField(savedTarget);
  useSeedText(textTarget);
  const trackerTask = useFeedSelector(
    (state) => state.view?.kind === 'thread' && state.view.trackerTask !== null,
    false,
  );
  // RP-01: only a conversation's field — the agent page's field and the edit field keep the arrow as it is.
  const lastOwn = useAuiState((s) =>
    textTarget === undefined
      ? null
      : lastOwnText(s.thread.messages, trackerTask),
  );
  const sendFailure = useSendFailure(newThreadFailure, textTarget);
  const scrollToBottom = useThreadViewport((state) => state.scrollToBottom);
  const failure = testRun === null ? sendFailure : testRun.failure;
  const sendFailed = failure !== null;
  const failureId = useId();
  const noteId = useId();
  const describedBy = [sendFailed && failureId, testRun !== null && noteId]
    .filter(Boolean)
    .join(' ');
  // What disables today's library "Send" by the conversation's state; the text itself is checked by `canSend`.
  const threadBlocked = useAuiState(
    (s) =>
      s.thread.isDisabled ||
      (s.thread.isRunning &&
        !s.thread.capabilities.queue &&
        s.thread.voice === undefined),
  );
  const textSendable = useAuiState((s) => s.composer.canSend);
  // conversation-files KD-3: a message may go while its files upload — it waits in the tray; Invariant 3 — not with a
  // failed tile.
  const uploadFailed = files.some((file) => file.status === 'failed');
  const sendDisabled =
    sendBlocked ||
    threadBlocked ||
    uploadFailed ||
    (!textSendable && files.length === 0);

  /**
   * Every submit of this form comes here: Enter (ComposerPrimitive.Input calls `form.requestSubmit()`) and the
   * send button alike. assistant-ui's own send runs after this handler only when the submit is not prevented, so
   * with the action chip the field starts a test run and never posts a message (KD-2, Invariant 2). With tiles the
   * form sends by itself through `thread.append` (conversation-files KD-2): the library's send refuses a message
   * without text, since it counts only its own attachments; the runtime's send takes the tiles.
   */
  const submit = (event: FormEvent<HTMLFormElement>) => {
    const withFiles = testRun === null && files.length > 0;
    if ((sendBlocked && testRun === null) || (withFiles && sendDisabled)) {
      event.preventDefault();
      return;
    }
    // The feed has no library run, so nothing brings a person who scrolled up back down: their own send does, and
    // from there the viewport follows the answer again.
    scrollToBottom();
    if (testRun !== null) {
      event.preventDefault();
      testRun.submit(aui.composer.getState().text);
    } else if (withFiles) {
      event.preventDefault();
      const { text } = aui.composer.getState();
      aui.composer.setText('');
      aui.thread.append(text);
    }
  };

  return (
    <ComposerPrimitive.Root
      className="relative flex w-full flex-col"
      onSubmit={submit}
    >
      {mention?.list}
      {/* TH-04: one solid box, radius xl, its shadow upward onto the feed. The seeded composer and a test run's take files (conversation-files KD-2).
          AC-11.1: the field's focus draws the one focus ring (2 px `--ring`, 1 px outside) around the whole box. */}
      <div
        data-slot="aui_composer-shell"
        className="bg-background shadow-lift @container focus-within:border-input has-[textarea:focus-visible]:outline-ring flex w-full cursor-text flex-col rounded-xl border has-[textarea:focus-visible]:outline-2 has-[textarea:focus-visible]:outline-offset-1"
      >
        {/* The field comes first in the DOM, so Tab goes field → chip → tiles' × → the row (conversation-files,
            Accessibility); `order` keeps the chip and the tiles above it. The field draws no ring of its own: the box
            shows the focus. */}
        <ComposerPrimitive.Input
          placeholder={placeholder}
          className="order-3 caret-primary placeholder:text-subtle-foreground max-h-[50dvh] min-h-9 w-full resize-none bg-transparent px-4 pt-3 pb-1 text-sm leading-[1.7] outline-none"
          rows={1}
          autoFocus={false}
          enterKeyHint="send"
          aria-label={t('composer.message')}
          aria-describedby={describedBy === '' ? undefined : describedBy}
          name="message"
          addAttachmentOnPaste={false}
          onPaste={
            onAttach === null
              ? undefined
              : (event) => {
                  // CF-02: text in the clipboard wins; only a clipboard without text attaches its files.
                  const { clipboardData } = event;
                  const pasted = Array.from(clipboardData.files);
                  if (
                    clipboardData.getData('text/plain') !== '' ||
                    pasted.length === 0
                  )
                    return;
                  event.preventDefault();
                  onAttach(pasted);
                }
          }
          data-shell-focus={focusTarget}
          disabled={testRun?.pending}
          {...mention?.fieldProps}
          onKeyDown={(event) => {
            // A key of the open `@` list is not the field's: Enter chooses instead of sending.
            if (mention?.onKeyDown(event) === true) return;
            const empty = aui.composer.getState().text === '';
            if (
              event.key === 'Backspace' &&
              onEmptyBackspace !== undefined &&
              empty
            )
              onEmptyBackspace();
            // RP-01, AC-09.1: the empty field takes the last own message; the list is closed in an empty field.
            if (event.key === 'ArrowUp' && empty && lastOwn !== null) {
              event.preventDefault();
              aui.composer.setText(lastOwn);
            }
          }}
        />
        {/* MN-02: the chip, then the pills, in one row that wraps. */}
        {chip !== null && (
          <div className="order-1 flex flex-wrap items-start gap-1.5 px-3 pt-3">
            {chip}
          </div>
        )}
        {fileRow}
        <ComposerAction
          sendDisabled={sendDisabled}
          sendHint={t(
            uploadFailed ? 'composer.files.sendBlocked' : 'composer.send',
          )}
          sendBlockedHint={uploadFailed}
          actions={actions}
          picker={picker}
          testRun={testRun}
        />
      </div>
      {fileLines}
      {sendFailed && (
        <p
          id={failureId}
          role="alert"
          data-slot="aui_composer-send-failure"
          className={FILE_LINE_CLASS}
        >
          {failure}
        </p>
      )}
      {testRun !== null && (
        <TestRunNote
          id={noteId}
          target={testRun.target}
          pending={testRun.pending}
        />
      )}
    </ComposerPrimitive.Root>
  );
};

/**
 * KD-2 UXRD: "Interrupt" next to "Send" while the agent works (`canInterrupt`); a pending
 * decision, an idle agent and a screen without a feed have none.
 */
const FeedInterrupt: FC = () => {
  const feed = useFeed();
  const interruptible = useFeedSelector(
    (state) => canInterrupt(state.view),
    false,
  );
  if (feed === null || !interruptible) return null;
  return <InterruptButton onInterrupt={() => feed.interrupt()} />;
};

/**
 * "Send" stays available while the agent works (FR-16); stopping the agent is "Interrupt". With the action
 * chip a submit button "Create and test" stands in its place.
 */
const ComposerAction: FC<{
  sendDisabled: boolean;
  /** The send button's tooltip: MC-4 while a tile failed to upload. */
  sendHint: string;
  /** The tooltip explains why the button is unavailable, so it shows on the disabled button too. */
  sendBlockedHint: boolean;
  actions: ReactNode;
  picker: ReactNode;
  testRun: TestRunStart | null;
}> = ({
  sendDisabled,
  sendHint,
  sendBlockedHint,
  actions,
  picker,
  testRun,
}) => {
  const t = useTranslations('chat');

  return (
    <div className="relative order-4 flex items-center justify-between gap-3 pt-1.5 pr-[13px] pb-2 pl-3.5">
      <div className="flex min-w-8 items-center gap-1">{actions}</div>
      <div className="flex min-w-0 items-center gap-1">
        {picker}
        <AuiIf condition={(s) => s.thread.capabilities.dictation}>
          <AuiIf condition={(s) => s.composer.dictation == null}>
            <ComposerPrimitive.Dictate
              render={
                <TooltipIconButton
                  tooltip={t('composer.dictate')}
                  side="bottom"
                  type="button"
                  variant="ghost"
                  size="icon"
                  className={COMPOSER_ICON_BUTTON}
                  aria-label={t('composer.startDictation')}
                />
              }
            >
              <MicIcon className="size-4" />
            </ComposerPrimitive.Dictate>
          </AuiIf>
          <AuiIf condition={(s) => s.composer.dictation != null}>
            <ComposerPrimitive.StopDictation
              render={
                <TooltipIconButton
                  tooltip={t('composer.stopDictation')}
                  side="bottom"
                  type="button"
                  variant="ghost"
                  size="icon"
                  className={cn(COMPOSER_ICON_BUTTON, 'text-destructive')}
                  aria-label={t('composer.stopDictation')}
                />
              }
            >
              <SquareIcon className="size-3.5 animate-pulse fill-current" />
            </ComposerPrimitive.StopDictation>
          </AuiIf>
        </AuiIf>
        <FeedInterrupt />
        <AuiIf condition={(s) => !shouldShowComposerResume(s)}>
          {testRun !== null ? (
            <TestRunSubmit target={testRun.target} pending={testRun.pending} />
          ) : (
            // The form's own submit button (conversation-files KD-2): the library's "Send" stays disabled without
            // text, so a message with only files could not go.
            <TooltipIconButton
              tooltip={sendHint}
              side="bottom"
              type="submit"
              variant="default"
              size="icon"
              // Focusable while disabled it carries `aria-disabled`, not `disabled`: it must look unavailable all the same.
              className={cn(COMPOSER_SEND_BUTTON, 'aria-disabled:opacity-50')}
              aria-label={t('composer.send')}
              disabled={sendDisabled}
              // A native disabled button gets no hover: the MC-4 hint of a failed tile must still show.
              focusableWhenDisabled={sendBlockedHint}
            >
              <CornerDownLeftIcon className="size-4" />
            </TooltipIconButton>
          )}
        </AuiIf>
        <AuiIf condition={shouldShowComposerResume}>
          <ComposerPrimitive.Resume
            render={
              <TooltipIconButton
                tooltip={t('composer.resume')}
                side="bottom"
                type="button"
                variant="default"
                size="icon"
                className={COMPOSER_SEND_BUTTON}
                aria-label={t('composer.resume')}
              />
            }
          >
            <PlayIcon className="size-4" />
          </ComposerPrimitive.Resume>
        </AuiIf>
      </div>
    </div>
  );
};

/** TH-08 under a failed reply, with «Try again» where the server takes a retry (turn-context KD-4). */
const MessageError: FC = () => (
  <MessagePrimitive.Error>
    <ReplyErrorBlock />
  </MessagePrimitive.Error>
);

/**
 * An answer's text: its visualization blocks offer "Open in panel" (feed-widgets FW-08) where the feed can open a tab,
 * by the same rule as a card's «Открыть» (KD-6).
 */
const AnswerText: FC = () => {
  const openTab = useOpenTab();
  const seq = useAuiState((s) => feedSeqOf(s.message.id));
  const { SelectionAction: selectionTakesAnswer } = useContext(
    ThreadComponentsContext,
  );
  // DC-3: a side chat is cut only after an answer without tool calls (improvements KD-3); a nested feed's answers
  // stand under no such action.
  const toolFree = useAuiState(
    (s) => s.message.metadata.custom['toolFree'] === true,
  );
  const sourceKey = useFeedSelector(
    (state) => viewSourceKeyOf(state.view),
    null,
  );
  const open: OpenVisualization | null =
    seq === null || sourceKey === null || openTab === null
      ? null
      : ({ start, end, name }, button) =>
          openTab(
            {
              kind: 'visualization',
              source: sourceOfKey(sourceKey),
              seq,
              start,
              end,
              name,
            },
            button,
          );
  return (
    <>
      <div
        {...MESSAGE_TEXT_PROPS}
        {...answerSeqProps(
          selectionTakesAnswer !== undefined && toolFree ? seq : null,
        )}
        className="outline-none"
      >
        <VisualizationPlaceContext value={{ kind: 'answer', open }}>
          <MarkdownText componentsByLanguage={visualizationLanguages} />
        </VisualizationPlaceContext>
      </div>
      <SelectionActionsPlace />
    </>
  );
};

const AssistantMessage: FC = () => {
  const {
    ToolFallback: ToolFallbackComponent = ToolFallback,
    ToolGroup,
    ReasoningGroup,
    TaskGroup: TaskGroupComponent,
  } = useContext(ThreadComponentsContext);
  const t = useTranslations('chat');
  const groupBy = TaskGroupComponent ? taskAwareGroupBy : messageGroupBy;
  const isBlank = useAuiState(isBlankReply);
  const isDraftReasoning = useAuiState(reasonsInDraft);
  const caption = useSourceCaption();
  const markProps = useMessageMarkProps();

  return (
    <MessagePrimitive.Root
      data-slot="aui_assistant-message-root"
      data-role="assistant"
      {...markProps}
      className={cn(
        'group/message relative [contain-intrinsic-size:auto_200px] [content-visibility:auto]',
        SELECTION_HOST_CLASS,
        SEARCH_MARK_CLASS,
        // The band reaches 4 px past the message on each side, half the feed's 8 px gap; the margin keeps the layout.
        'data-search-target:-my-1 data-search-target:py-1',
      )}
    >
      {isBlank ? (
        <MessageError />
      ) : (
        <>
          <div
            data-slot="aui_assistant-message-content"
            className="text-foreground px-2 text-sm leading-relaxed wrap-break-word"
          >
            {caption !== null && (
              <SourceCaption text={caption} className="mb-1" />
            )}
            <MessagePrimitive.GroupedParts groupBy={groupBy}>
              {({ part, children }) => {
                switch (part.type) {
                  case 'group-chainOfThought':
                    return (
                      <div data-slot="aui_chain-of-thought">{children}</div>
                    );
                  case 'group-task':
                    return TaskGroupComponent ? (
                      <TaskGroupComponent group={part} />
                    ) : null;
                  case 'group-tool':
                    if (ToolGroup) {
                      return <ToolGroup group={part}>{children}</ToolGroup>;
                    }
                    return (
                      <DefaultToolGroup group={part}>
                        {children}
                      </DefaultToolGroup>
                    );
                  case 'group-reasoning': {
                    if (ReasoningGroup) {
                      return (
                        <ReasoningGroup group={part}>{children}</ReasoningGroup>
                      );
                    }
                    const running =
                      part.status.type === 'running' || isDraftReasoning;
                    return (
                      <ReasoningRoot streaming={running}>
                        <ReasoningTrigger
                          active={running}
                          duration={reasoningDuration(part.timing)}
                        />
                        <ReasoningContent aria-busy={running}>
                          <ReasoningText>{children}</ReasoningText>
                        </ReasoningContent>
                      </ReasoningRoot>
                    );
                  }
                  case 'text':
                    return <AnswerText />;
                  case 'reasoning':
                    return <Reasoning {...part} />;
                  case 'tool-call':
                    return part.toolUI ?? <ToolFallbackComponent {...part} />;
                  case 'data':
                    return part.dataRendererUI;
                  case 'file':
                    return (
                      <div
                        data-slot="aui_assistant-message-file"
                        className="py-1"
                      >
                        <MessageFile {...part} />
                      </div>
                    );
                  case 'image':
                    return (
                      <div
                        data-slot="aui_assistant-message-image"
                        className="py-1"
                      >
                        <MessageImage {...part} />
                      </div>
                    );
                  case 'indicator':
                    return (
                      <span
                        data-slot="aui_assistant-message-indicator"
                        className="animate-pulse font-sans"
                        aria-label={t('replying')}
                      >
                        {'●'}
                      </span>
                    );
                  default:
                    return null;
                }
              }}
            </MessagePrimitive.GroupedParts>
            <MessageError />
          </div>

          {/* TH-10: the row's place is kept while the answer is written, so the end of a reply does not shift the feed. */}
          <div
            data-slot="aui_assistant-message-footer"
            className="ms-1 min-h-6 pt-1 touch:min-h-10"
          >
            <AssistantActionBar />
          </div>
        </>
      )}
    </MessagePrimitive.Root>
  );
};

// A reply with no parts that is not being generated (e.g. the stub an error before the first token
// leaves) shows no row: only its error block, if any.
const isBlankReply = (s: AssistantState) =>
  s.message.parts.length === 0 && s.message.status?.type !== 'running';

const hasVisibleText = (s: AssistantState) =>
  s.message.parts.some(
    (part) => part.type === 'text' && part.text.trim() !== '',
  );

/** The feed's draft is `complete` for the library, so its reasoning is going while the answer has no text (model-catalogue KD-5). */
const reasonsInDraft = (s: AssistantState) =>
  feedKindOf(s) === 'draft' &&
  !s.message.parts.some((part) => part.type === 'text');

// The feed's draft is `complete` for the library (so "Send" stays open) and is still being written.
const isGeneratingReply = (s: AssistantState) =>
  s.message.status?.type === 'running' || feedKindOf(s) === 'draft';

/**
 * TH-10: the action bar stays rendered (and in Tab order) on every message. Only the last message
 * shows it at rest; earlier ones reveal it on hover or focus within the message, and a coarse
 * pointer always shows it. Hidden by opacity only — never display:none or visibility:hidden.
 */
const useActionBarVisibility = () => {
  const isLast = useAuiState((s) => s.message.isLast);
  return isLast
    ? undefined
    : 'opacity-0 transition-opacity duration-150 group-hover/message:opacity-100 group-focus-within/message:opacity-100 pointer-coarse:opacity-100';
};

const MessageCopy: FC = () => {
  const t = useTranslations('chat');
  return (
    <>
      <AuiIf condition={hasVisibleText}>
        <ActionBarPrimitive.Copy
          render={<TooltipIconButton tooltip={t('copy')} />}
        >
          <AuiIf condition={(s) => s.message.isCopied}>
            <CheckIcon className="animate-in zoom-in-50 fade-in duration-200 ease-out" />
          </AuiIf>
          <AuiIf condition={(s) => !s.message.isCopied}>
            <CopyIcon className="animate-in zoom-in-75 fade-in duration-150" />
          </AuiIf>
        </ActionBarPrimitive.Copy>
      </AuiIf>
      <CopiedStatus />
    </>
  );
};

/** "Copied" goes to the shell's only live region (UXRD, announcements). */
const CopiedStatus: FC = () => {
  const { announcer } = useShellServices();
  const isCopied = useAuiState((s) => s.message.isCopied);
  useEffect(() => {
    if (isCopied) announcer.getState().announce('announce.copied');
  }, [isCopied, announcer]);
  return null;
};

const AssistantActionBar: FC = () => {
  const t = useTranslations('chat');
  const { AssistantActions, MessageLink } = useContext(ThreadComponentsContext);
  const visibility = useActionBarVisibility();
  return (
    <AuiIf condition={(s) => !isGeneratingReply(s)}>
      <ActionBarPrimitive.Root
        className={cn(MESSAGE_ACTIONS_CLASS, visibility)}
      >
        <MessageCopy />
        {MessageLink !== undefined && <MessageLink />}
        {AssistantActions !== undefined && <AssistantActions />}
        <AuiIf condition={(s) => s.thread.capabilities.feedback}>
          <ActionBarPrimitive.FeedbackPositive
            render={
              <TooltipIconButton
                tooltip={t('feedback.positive')}
                className="data-[submitted=true]:bg-accent data-[submitted=true]:text-accent-foreground"
              />
            }
          >
            <ThumbsUpIcon />
          </ActionBarPrimitive.FeedbackPositive>
          <ActionBarPrimitive.FeedbackNegative
            render={
              <TooltipIconButton
                tooltip={t('feedback.negative')}
                className="data-[submitted=true]:bg-accent data-[submitted=true]:text-accent-foreground"
              />
            }
          >
            <ThumbsDownIcon />
          </ActionBarPrimitive.FeedbackNegative>
        </AuiIf>
      </ActionBarPrimitive.Root>
    </AuiIf>
  );
};

const MessageFile: FileMessagePartComponent = (part) => {
  const image = part.mimeType.toLowerCase().startsWith('image/')
    ? getFileHref(part.data, part.mimeType, part.sourceType)
    : null;
  if (!image) return <File {...part} />;
  return (
    <MessageImage
      type="image"
      image={image}
      status={part.status}
      {...(part.filename !== undefined && { filename: part.filename })}
    />
  );
};

function isChipRecord(value: unknown): value is ChipRecord {
  return ChipRecordSchema.safeParse(value).success;
}

function isScheduleMark(value: unknown): value is ScheduleMark {
  return ScheduleMarkSchema.safeParse(value).success;
}

/** conversation-files CF-06: the message's files over its bubble, addressed by the conversation the feed stands in. */
const UserMessageFiles: FC<{ files: readonly FileSummary[] }> = ({ files }) => {
  const threadId = useFeedSelector((state) => feedThreadIdOf(state.view), null);
  if (files.length === 0 || threadId === null) return null;
  return <MessageFiles files={files} threadId={threadId} />;
};

const UserMessage: FC = () => {
  const { TaskBrief, UserMessageBody = PlainUserMessageBody } = useContext(
    ThreadComponentsContext,
  );
  const isTask = useAuiState((s) => feedKindOf(s) === 'task');
  // custom-agents KD-5: the record chip the message was sent with (`FeedMessageMeta.record`).
  const sentRecord = useAuiState(
    (s): unknown => s.message.metadata.custom['record'],
  );
  const record = isChipRecord(sentRecord) ? sentRecord : null;
  // schedules SH-07: the schedule that sent the message (`FeedMessageMeta.schedule`).
  const sentBy = useAuiState(
    (s): unknown => s.message.metadata.custom['schedule'],
  );
  const schedule = isScheduleMark(sentBy) ? sentBy : null;
  // create-and-test CT-03: the test run's description is sent with the action chip, without «✕».
  const testRun = useAuiState(
    (s) => s.message.metadata.custom['testRun'] === true,
  );
  // AV-03: a deep agent's task reads as its brief.
  const Brief = isTask ? TaskBrief : undefined;
  const t = useTranslations('chat');
  const sourceCaptionText = useSourceCaption();
  const caption = Brief ? t('caption.brief') : sourceCaptionText;
  const markProps = useMessageMarkProps();
  const taskHidden = useContext(TaskHiddenContext);
  const files = useMessageFiles();
  const mentions = useMessageMentions();
  // CF-06: a message of files only has no bubble — the library draws its empty text part, which `:empty` misses.
  const textShown = useAuiState(hasVisibleText);
  const bubbleShown = textShown || Brief !== undefined || files.length === 0;
  // A deep agent's run shows its task above the feed: only the task's files stay, first in the feed (CF-06).
  if (isTask && taskHidden)
    return files.length === 0 ? null : (
      <MessagePrimitive.Root className="flex flex-col items-end">
        <UserMessageFiles files={files} />
      </MessagePrimitive.Root>
    );
  return (
    <MessagePrimitive.Root
      data-slot="aui_user-message-root"
      className={cn(
        'group/message flex flex-col items-end gap-1 [contain-intrinsic-size:auto_120px] [content-visibility:auto]',
        SELECTION_HOST_CLASS,
        UPPER_THIRD_CLASS,
      )}
      data-role="user"
      {...markProps}
    >
      {schedule !== null && Brief === undefined ? (
        <ScheduleCaption mark={schedule} />
      ) : (
        caption !== null && <SourceCaption text={caption} />
      )}
      {record !== null && (
        <RecordLabel
          chip={record}
          variant="under"
          href={recordPath(record.id)}
        />
      )}
      {testRun && (
        <Chip icon={TEST_RUN_ICON} name={t('composer.testRun.name')} />
      )}
      {/* MN-03: the message's pills over the bubble, before its tiles. */}
      <MessagePills mentions={mentions} />
      <UserMessageFiles files={files} />

      {/* TH-01: the bubble on the right, at most 70 % of the column; TH-10: its actions under it at its right edge. */}
      <UserMessageBody>
        <div className="flex w-full min-w-0 flex-col items-end">
          {bubbleShown && (
            <div
              // A task's brief is not the message's text: no selection actions over it (DC-1).
              {...(Brief ? {} : MESSAGE_TEXT_PROPS)}
              className={cn(
                'aui-user-message-content peer border-border-seam bg-surface-recessed text-foreground max-w-[70%] rounded-xl border px-4 py-2.5 text-sm leading-relaxed wrap-break-word outline-none empty:hidden',
                SEARCH_MARK_USER_BUBBLE_CLASS,
              )}
            >
              {Brief ? (
                <Brief />
              ) : (
                <MessagePrimitive.Parts components={USER_PART_COMPONENTS} />
              )}
            </div>
          )}
          {bubbleShown && Brief === undefined && <SelectionActionsPlace />}
          {/* A message of files only keeps its actions: it can be edited (CF-11). */}
          <div
            className={cn(
              'pt-1 pe-3',
              files.length === 0 && 'peer-empty:hidden',
            )}
          >
            <UserActionBar />
          </div>
        </div>
      </UserMessageBody>
    </MessagePrimitive.Root>
  );
};

/**
 * An employee's text (composer-context KD-4, SQ-04): runs of «> » lines as a quote block styled as an answer's
 * quote, without the marks; other lines as text with their line breaks. No Markdown: the text stays as typed.
 */
const UserText: TextMessagePartComponent = ({ text }) => (
  <>
    {quotePieces(text).map((piece, index) =>
      piece.quote ? (
        <blockquote
          key={index}
          className="text-muted-foreground my-1 border-s-2 ps-3 whitespace-pre-line first:mt-0 last:mb-0"
        >
          {piece.text}
        </blockquote>
      ) : (
        <p key={index} className="m-0 whitespace-pre-line">
          {piece.text}
        </p>
      ),
    )}
  </>
);

const USER_PART_COMPONENTS = { Text: UserText };

const PlainUserMessageBody: FC<{ children: ReactNode }> = ({ children }) =>
  children;

const UserActionBar: FC = () => {
  const { UserActions, MessageLink, UserTrailingActions } = useContext(
    ThreadComponentsContext,
  );
  const visibility = useActionBarVisibility();
  return (
    <ActionBarPrimitive.Root className={cn(MESSAGE_ACTIONS_CLASS, visibility)}>
      {UserActions !== undefined && <UserActions />}
      <MessageCopy />
      {MessageLink !== undefined && <MessageLink />}
      {UserTrailingActions !== undefined && <UserTrailingActions />}
    </ActionBarPrimitive.Root>
  );
};
