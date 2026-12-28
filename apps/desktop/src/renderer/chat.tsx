import {
  Activity,
  useCallback,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { useTranslations } from 'use-intl';
import { toast } from 'sonner';
import { LoaderCircle } from 'lucide-react';
import { useDesktopChoices } from './choices';
import { ClockIcon } from 'lucide-react';
import { useAttachments } from './attachments';
import {
  isActive,
  isChatFailureReason,
  quotedText,
  recordPath,
  type ChatApi,
  type SeedChip,
  type Pill,
} from '@overture-os/client';
import {
  CHAT_MESSAGE_MAX_LENGTH,
  type CurrentUser,
  type RecordSummary,
  toToolChoice,
  type ModelChoice,
  type ThreadSummary,
} from '@overture-os/contracts';
import {
  ArchivedStrip,
  AnswerLinkContext,
  AnswerLink,
  StateBadge,
  Button,
  ChatFeed,
  ChatFrame,
  ChatComposer,
  ChatWelcome,
  COMPOSER_INPUT,
  ComposerToolbar,
  ComposerAddMenu,
  ComposerActionRow,
  PlanToggle,
  MyPromptsAction,
  MyPromptsDialog,
  DelayedTray,
  SendLaterDialog,
  type Resource,
  useMediaQuery,
  insertPrompt,
  useCompactCommand,
  ComposerInterruptButton,
  ChatMeter,
  ChatModelMenu,
  MODEL_PICKER_SKELETON,
  type ModelListResource,
  ComposerQuote,
  MessageEditProvider,
  ConversationWaitingStack,
  builtinName,
} from '@overture-os/ui';
import { createConversation, emptyFeed } from './conversation';
import { AgentTreeSection, orderAgents } from '@overture-os/ui';
import { DesktopConnectCard } from './connect-card';
import { useToastScope } from './toast-scope';
import { FilePanelContext, type OpenPanelTab } from './conversation-files';
import type { OverviewRead } from './conversation-overview';
import { SelectionAside, type AskAside } from './ask-aside';
import { Messages, UserMessage } from './messages';
import { followAnswerLink, type OpenThreadById } from './visualization';
import { useSearchTarget, type FeedTarget } from './search';
import { useRestoreThread } from './archive';
import type { HistoryActions } from './history-actions';

export type BesideDraft = {
  input: string;
  quote?: string;
  chips?: readonly SeedChip[];
  pills?: readonly Pill[];
  plan?: boolean;
};

type ChatProps = {
  besideDraft?: BesideDraft;
  askAside?: AskAside;
  user: CurrentUser;
  models: ModelListResource;
  records: Resource<RecordSummary[]>;
  thread: ThreadSummary | null;
  history: readonly ThreadSummary[] | null;
  active: boolean;
  fork: HistoryActions['fork'];
  openThread: OpenThreadById;
  openPanelTab: OpenPanelTab;
  onOverview?: (value: OverviewRead) => void;
  deleted: (id: string) => void;
  target: FeedTarget;
  update: (thread: ThreadSummary) => void;
  reloadHistory: () => Promise<void>;
  setArchived: ChatApi['setThreadArchived'];
};

export function Chat({
  besideDraft,
  askAside,
  user,
  models,
  records,
  thread,
  history,
  active,
  fork,
  openThread,
  openPanelTab,
  onOverview,
  deleted,
  target,
  update,
  reloadHistory,
  setArchived,
}: ChatProps) {
  const t = useTranslations();
  const toasterId = useToastScope();
  const readRecordNames = useCallback(async () => {
    const list = records.data ?? (await window.desktop.listRecords());
    return Object.fromEntries(
      list.map((record) => [
        record.id,
        builtinName(record, user.language ?? 'en'),
      ]),
    );
  }, [records.data, user.language]);
  const { restore, error: restoreError } = useRestoreThread(setArchived);
  const [choice, setChoice] = useState<ModelChoice | null>(null);
  const [stopFailed, setStopFailed] = useState(false);
  const [feed, setFeed] = useState(emptyFeed);
  const [conversation] = useState(() =>
    createConversation(thread, setFeed, update, deleted, reloadHistory),
  );
  const [input, setInput] = useState(besideDraft?.input ?? '');
  const [promptsOpen, setPromptsOpen] = useState(false);
  const [plan, setPlan] = useState(besideDraft?.plan ?? false);
  const [laterOpen, setLaterOpen] = useState(false);
  const narrow = useMediaQuery('(max-width: 767px)');
  const [announcement, setAnnouncement] = useState('');
  const [compacting, setCompacting] = useState(false);
  const [compactFailed, setCompactFailed] = useState(false);
  const compactCommand = useCompactCommand();
  const trainer = feed.view?.training?.isRoot === true;
  const [quote, setQuote] = useState(besideDraft?.quote);
  const text = quotedText(quote, input.trim()) ?? input.trim();
  function placeQuote(value?: string) {
    setQuote(value);
    field.current?.focus();
  }
  const [sending, setSending] = useState(false);
  const [failed, setFailed] = useState(false);
  const [earlier, setEarlier] = useState(false);
  const scroller = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  const dock = useRef<HTMLDivElement>(null);
  const attachments = useAttachments(user.maxFileMb, field, sending);
  const { view, draft, error } = feed;
  const waitingStack = useRef<{ reveal: (id: string) => void } | null>(null);
  const threadId = thread?.id;
  const compact = useCallback(async () => {
    if (!view?.chat.compactable || compacting) return;
    setCompacting(true);
    setCompactFailed(false);
    try {
      await conversation.compact(view.thread.id);
    } catch {
      setCompactFailed(true);
    } finally {
      setCompacting(false);
    }
  }, [view, compacting, conversation]);
  useEffect(() => {
    if (active && threadId && onOverview)
      onOverview({
        threadId,
        view,
        error,
        conversation,
        reveal: (id) => waitingStack.current?.reveal(id),
        compact: view?.chat.compactable && !compacting ? compact : undefined,
      });
  }, [
    active,
    threadId,
    view,
    error,
    conversation,
    onOverview,
    compacting,
    compact,
  ]);
  const choices = useDesktopChoices({
    records: records.data ?? [],
    user,
    threadId: thread?.id,
    input,
    setInput,
    plan,
    field,
    initial: besideDraft,
    enabled: !trainer && !sending,
    compact: view?.chat.compactable && !compacting ? compact : undefined,
  });
  useLayoutEffect(() => {
    if (besideDraft)
      Object.assign(besideDraft, {
        input,
        quote,
        plan,
        chips: choices.chips,
        pills: choices.pills,
      });
  }, [besideDraft, input, quote, plan, choices.chips, choices.pills]);
  const message = {
    text,
    ...(!thread && choice),
    ...(!trainer &&
      choices.tools.length > 0 && { tools: choices.tools.map(toToolChoice) }),
    ...(!trainer &&
      choices.pills.length > 0 && {
        mentions: choices.pills.map((p) => p.ref),
      }),
    ...(attachments.fileIds.length > 0 && { files: attachments.fileIds }),
  };
  function clearSentMessage() {
    attachments.clear();
    choices.clear();
    setPlan(false);
    setInput('');
    if (text) setQuote(undefined);
  }
  const onAccepted = useEffectEvent((payload: string) => {
    if (JSON.stringify(message) === payload) clearSentMessage();
    setFailed(false);
  });

  const follow = useRef(true);
  useEffect(() => conversation.close, [conversation]);
  useEffect(() => {
    if (active) return conversation.activate();
  }, [active, conversation]);
  useEffect(() => {
    if (!history || !failed) return;
    const accepted = conversation.reconcile(history);
    if (accepted !== undefined) onAccepted(accepted);
  }, [conversation, history, failed]);

  useLayoutEffect(() => {
    const el = scroller.current;
    if (active && el && follow.current) el.scrollTop = el.scrollHeight;
  }, [active, feed, sending]);
  useSearchTarget(target, active, feed, scroller, follow, conversation);

  async function openAnswerLink(href: string) {
    const threadId = view?.thread.id ?? thread?.id;
    if (!threadId) return;
    try {
      await followAnswerLink(href, threadId, openThread);
    } catch {
      toast.error(t('chat.linkOpenFailed'), { toasterId });
    }
  }
  const later = !view?.entries.length
    ? 'noMessages'
    : attachments.uploadFailed
      ? 'failed'
      : attachments.blocked
        ? 'uploading'
        : !input.trim() && !attachments.fileIds.length
          ? 'noText'
          : 'hint';
  const welcome = !thread && !sending && !view && !draft;
  const working = view?.chat.status === 'working';
  const busy = !!view && isActive(view.chat.status);
  const disabled =
    sending ||
    attachments.blocked ||
    text.length > CHAT_MESSAGE_MAX_LENGTH ||
    (!input.trim() && !attachments.fileIds.length) ||
    (!!thread && !view);
  async function choose(next: ModelChoice) {
    if (!thread) {
      setChoice(next);
      return;
    }
    await window.desktop.setThreadModel(thread.id, next);
    await conversation.reload();
  }
  async function interrupt() {
    if (!thread) return;
    setStopFailed(false);
    try {
      await window.desktop.interruptThread(thread.id);
      await conversation.reload();
    } catch {
      setStopFailed(true);
    }
    field.current?.focus();
  }

  async function send() {
    if (disabled) return;
    setFailed(false);
    setSending(true);
    follow.current = true;
    try {
      await conversation.send(message);
      clearSentMessage();
    } catch {
      setFailed(true);
    } finally {
      setSending(false);
      field.current?.focus();
    }
  }
  async function loadEarlier() {
    setEarlier(true);
    await conversation.earlier();
    setEarlier(false);
  }

  return (
    <FilePanelContext
      value={threadId ? { threadId, open: openPanelTab } : null}
    >
      <ChatFrame
        overlay={
          active &&
          askAside && <SelectionAside feed={scroller} ask={askAside} />
        }
        viewport={
          <div
            ref={scroller}
            className="overflow-y-auto"
            onScroll={(event) => {
              const el = event.currentTarget;
              follow.current =
                el.scrollHeight - el.scrollTop - el.clientHeight < 48;
            }}
          />
        }
        welcome={
          welcome && (
            <ChatWelcome
              as="h1"
              title={t('shell.welcome.title')}
              hint={t('shell.welcome.hint')}
            />
          )
        }
        footer={
          <div ref={dock}>
            {view && (
              <Activity mode={active ? 'visible' : 'hidden'}>
                <ConversationWaitingStack
                  renderConnect={(props) => (
                    <DesktopConnectCard {...props} threadId={view.thread.id} />
                  )}
                  revealRef={waitingStack}
                  area={dock}
                  readBriefLearning={window.desktop.readBriefLearning}
                  trainingCapUsd={user.trainingCapUsd}
                  renderOfferedRecord={(agent) => {
                    const row = records.data?.find(
                      (record) => record.id === agent.id,
                    );
                    const name = builtinName(
                      {
                        name: agent.name,
                        builtinKey: row?.builtinKey ?? null,
                        plugin: row?.plugin ?? null,
                      },
                      user.language ?? 'en',
                    );
                    if (records.data && !row)
                      return (
                        <span className="flex items-center gap-1.5 text-ui font-medium">
                          {name}
                          <StateBadge state="off">
                            {t('library.label.unavailable', {
                              kind: agent.kind,
                            })}
                          </StateBadge>
                        </span>
                      );
                    return (
                      <AnswerLinkContext value={openAnswerLink}>
                        <AnswerLink
                          title={name}
                          className="text-foreground self-start text-ui font-medium underline-offset-2 hover:underline"
                          policy={{
                            kind: 'new-tab',
                            href: recordPath(agent.id),
                          }}
                        >
                          {name}
                        </AnswerLink>
                      </AnswerLinkContext>
                    );
                  }}
                  readRecordNames={readRecordNames}
                  decisions={view.decisions}
                  rootAgentId={view.chat.rootAgentId}
                  onDecide={conversation.decide}
                />
              </Activity>
            )}
            {view && (
              <AgentTreeSection
                agents={orderAgents(view.agents)}
                openAgent={(agent, opener) =>
                  openPanelTab({ kind: 'agent', ...agent }, opener)
                }
              />
            )}
            {view && (
              <DelayedTray
                delayed={view.delayed}
                folded={narrow && view.decisions.length > 0}
                sendNow={(id) => conversation.sendDelayed(view.thread.id, id)}
                remove={(id) => conversation.deleteDelayed(view.thread.id, id)}
                onDeleted={() => setAnnouncement(t('announce.delayedDeleted'))}
                focusField={() => field.current?.focus()}
              />
            )}
            <form
              className="relative flex flex-col gap-2"
              onDragOver={(event) => {
                if (event.dataTransfer.types.includes('Files'))
                  event.preventDefault();
              }}
              onDrop={(event) => {
                if (!event.dataTransfer.files.length) return;
                event.preventDefault();
                attachments.attach([...event.dataTransfer.files]);
              }}
              onSubmit={(event) => {
                event.preventDefault();
                void send();
              }}
            >
              {thread?.archivedAt && (
                <>
                  <ArchivedStrip
                    threadId={thread.id}
                    restore={restore}
                    focusComposer={() => field.current?.focus()}
                  />
                  {restoreError}
                </>
              )}
              {choices.list}
              <ChatComposer
                toolbar={
                  <ComposerToolbar
                    actions={
                      <>
                        <ComposerAddMenu
                          onOpen={records.reload}
                          maxFileMb={user.maxFileMb}
                          attach={attachments.attach}
                          field={
                            promptsOpen || laterOpen
                              ? false
                              : () => field.current
                          }
                          disabled={sending}
                        >
                          {!trainer && (
                            <MyPromptsAction
                              onClick={() => setPromptsOpen(true)}
                            />
                          )}
                          {!trainer && (
                            <>
                              <ComposerActionRow
                                icon={ClockIcon}
                                name={t('chat.composer.later.name')}
                                hint={t(`chat.composer.later.${later}`)}
                                disabled={later !== 'hint'}
                                onClick={() => setLaterOpen(true)}
                              />
                              {choices.menu}
                            </>
                          )}
                          {view?.chat.compactable && (
                            <ComposerActionRow
                              icon={compactCommand.icon}
                              name={compactCommand.name}
                              hint={compactCommand.hint}
                              disabled={compacting}
                              onClick={() => void compact()}
                            />
                          )}
                        </ComposerAddMenu>
                        {!trainer && !choices.testRun && (
                          <PlanToggle
                            on={plan}
                            onChange={setPlan}
                            disabled={sending}
                          />
                        )}
                      </>
                    }
                    picker={
                      <>
                        {view && <ChatMeter chat={view.chat} />}
                        {sending && !thread ? (
                          MODEL_PICKER_SKELETON
                        ) : (
                          <ChatModelMenu
                            list={models}
                            fresh={!thread}
                            value={thread ? (view?.chat ?? null) : choice}
                            running={busy}
                            trainer={view?.training?.isRoot === true}
                            onChoose={choose}
                            failureText={() => t('errors.modelChoice.failed')}
                          />
                        )}
                      </>
                    }
                    interrupt={
                      busy && (
                        <ComposerInterruptButton
                          type="button"
                          label={t('agents.interrupt')}
                          onClick={() => void interrupt()}
                        />
                      )
                    }
                    sendDisabled={disabled}
                    sendHint={t(
                      attachments.uploadFailed
                        ? 'chat.composer.files.sendBlocked'
                        : 'chat.composer.send',
                    )}
                    sendBlockedHint={attachments.uploadFailed}
                  />
                }
              >
                <textarea
                  {...choices.fieldProps}
                  ref={field}
                  data-shell-focus={
                    besideDraft ? 'beside-composer' : 'composer'
                  }
                  autoFocus={target === 'composer'}
                  rows={1}
                  value={input}
                  readOnly={sending}
                  className={COMPOSER_INPUT}
                  maxLength={Math.max(
                    0,
                    CHAT_MESSAGE_MAX_LENGTH -
                      (text.length - input.trim().length),
                  )}
                  placeholder={
                    trainer ? t('chat.placeholder') : choices.placeholder
                  }
                  aria-label={t('chat.composer.message')}
                  enterKeyHint="send"
                  name="message"
                  onPaste={(event) => {
                    const data = event.clipboardData;
                    if (!data.files.length || data.getData('text/plain'))
                      return;
                    event.preventDefault();
                    attachments.attach([...data.files]);
                  }}
                  onChange={(event) => {
                    choices.fieldProps.onChange(event);
                    setInput(event.target.value);
                  }}
                  onKeyDown={(event) => {
                    choices.onKeyDown(event);
                    if (
                      !event.defaultPrevented &&
                      event.key === 'Enter' &&
                      !event.shiftKey &&
                      !event.nativeEvent.isComposing
                    ) {
                      event.preventDefault();
                      event.currentTarget.form?.requestSubmit();
                    }
                  }}
                />
                {quote && (
                  <ComposerQuote text={quote} dismiss={() => placeQuote()} />
                )}
                {choices.labels}
                {attachments.row}
              </ChatComposer>
              <SendLaterDialog
                open={laterOpen}
                onOpenChange={setLaterOpen}
                tools={choices.tools}
                schedule={async (sendAt) => {
                  if (!view) return;
                  await conversation.delay(view.thread.id, {
                    text: message.text,
                    sendAt,
                    tools: message.tools ?? [],
                    mentions: message.mentions ?? [],
                    files: attachments.fileIds,
                  });
                  clearSentMessage();
                }}
                onScheduled={(when) =>
                  setAnnouncement(t('announce.delayedScheduled', { when }))
                }
                finalFocus={() => field.current}
              />
              <span className="sr-only" role="status">
                {announcement}
              </span>
              <MyPromptsDialog
                open={promptsOpen}
                onOpenChange={setPromptsOpen}
                threadId={view?.entries.length ? view.thread.id : null}
                finalFocus={() => field.current}
                listPrompts={window.desktop.listPrompts}
                setStar={async (row, starred) => {
                  if (row.threadId === thread?.id) {
                    await conversation.setStar(row.seq, row.text, starred);
                  } else {
                    await (
                      starred
                        ? window.desktop.starMessage
                        : window.desktop.unstarMessage
                    )(row.threadId, row.seq);
                  }
                }}
                onChoose={(prompt) =>
                  insertPrompt(field.current, input, prompt, setInput)
                }
              />
              {attachments.lines}
              {compactFailed && (
                <p role="alert" className="text-caption text-destructive">
                  {t('agents.event.compaction_failed')}
                </p>
              )}
              {busy && stopFailed && (
                <p role="alert" className="text-caption text-destructive">
                  {t('agents.header.stopFailed')}
                </p>
              )}

              {failed && (
                <p
                  role="alert"
                  className="mt-2 px-2 text-caption text-destructive"
                >
                  {t('chat.sendFailed')}
                </p>
              )}
            </form>
          </div>
        }
      >
        {view?.hasOlder && (
          <Button
            className="text-muted-foreground mb-6 self-center"
            variant="ghost"
            size="sm"
            disabled={earlier}
            onClick={() => void loadEarlier()}
          >
            {t(earlier ? 'chat.loadingEarlier' : 'chat.loadEarlier')}
          </Button>
        )}
        <ChatFeed>
          <MessageEditProvider threadId={thread?.id ?? null}>
            <AnswerLinkContext value={openAnswerLink}>
              <Messages
                searchMatch={
                  target && target !== 'composer' && 'callId' in target
                    ? target
                    : null
                }
                askAside={askAside}
                view={view}
                draft={draft}
                reasoningTimes={feed.reasoningTimes}
                quote={placeQuote}
                setStar={conversation.setStar}
                fork={fork}
                retry={conversation.retry}
                openPanelTab={openPanelTab}
                openThread={openThread}
              />
            </AnswerLinkContext>
          </MessageEditProvider>
          {view?.pending.map(
            (item) =>
              item.source === 'user' && (
                <UserMessage
                  key={item.messageId}
                  id={item.messageId}
                  text={item.text}
                  files={item.files}
                  actions={
                    <span className="block text-caption text-muted-foreground">
                      {t('agents.status.queued')}
                    </span>
                  }
                />
              ),
          )}
          {!welcome &&
            !error &&
            ((!view && !sending && !draft) || (working && !draft?.text)) && (
              <p
                role="status"
                data-role="assistant"
                className="flex items-center gap-2 text-muted-foreground"
              >
                <LoaderCircle className="size-4 animate-spin" />
                {t(working ? 'chat.replying' : 'chat.historyLoading')}
              </p>
            )}
          {view?.chat.status === 'failed' &&
            !isChatFailureReason(view.chat.failureReason) && (
              <p role="alert" className="text-destructive">
                {t('errors.replyFailed')}
              </p>
            )}
          {error && (
            <div role="alert" className="text-destructive">
              {t(error)}{' '}
              <Button
                size="sm"
                variant="link"
                disabled={earlier}
                onClick={() => {
                  if (error === 'chat.loadEarlierFailed') void loadEarlier();
                  else if (error === 'chat.connectFailed')
                    conversation.connect();
                  else void conversation.reload();
                }}
              >
                {t('chat.loadEarlierRetry')}
              </Button>
            </div>
          )}
        </ChatFeed>
      </ChatFrame>
    </FilePanelContext>
  );
}
