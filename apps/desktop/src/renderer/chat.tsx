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
import { useAttachments } from './attachments';
import {
  isActive,
  isChatFailureReason,
  quotedText,
  type ChatApi,
} from '@overture-os/client';
import {
  CHAT_MESSAGE_MAX_LENGTH,
  type CurrentUser,
  type ModelChoice,
  type ThreadSummary,
} from '@overture-os/contracts';
import {
  ArchivedStrip,
  AnswerLinkContext,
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
import { Messages, UserMessage } from './messages';
import { useSearchTarget, type FeedTarget } from './search';
import { useRestoreThread } from './archive';
import type { HistoryActions } from './history-actions';

type ChatProps = {
  user: CurrentUser;
  models: ModelListResource;
  tabKey: string;
  thread: ThreadSummary | null;
  history: readonly ThreadSummary[] | null;
  active: boolean;
  fork: HistoryActions['fork'];
  openThread: (id: string, target?: { seq: number }) => Promise<void>;
  deleted: (id: string) => void;
  target: FeedTarget;
  update: (key: string, thread: ThreadSummary) => void;
  reloadHistory: () => Promise<void>;
  setArchived: ChatApi['setThreadArchived'];
};

export function Chat({
  user,
  models,
  tabKey,
  thread,
  history,
  active,
  fork,
  openThread,
  deleted,
  target,
  update,
  reloadHistory,
  setArchived,
}: ChatProps) {
  const t = useTranslations();
  const readRecordNames = useCallback(async () => {
    const records = await window.desktop.readRecordNames();
    return Object.fromEntries(
      records.map((record) => [
        record.id,
        builtinName(record, user.language ?? 'en'),
      ]),
    );
  }, [user.language]);
  const { restore, error: restoreError } = useRestoreThread(setArchived);
  const [choice, setChoice] = useState<ModelChoice | null>(null);
  const [stopFailed, setStopFailed] = useState(false);
  const [feed, setFeed] = useState(emptyFeed);
  const [conversation] = useState(() =>
    createConversation(
      thread,
      setFeed,
      (summary) => update(tabKey, summary),
      deleted,
      reloadHistory,
    ),
  );
  const [input, setInput] = useState('');
  const [promptsOpen, setPromptsOpen] = useState(false);
  const [plan, setPlan] = useState(false);
  const [compacting, setCompacting] = useState(false);
  const [compactFailed, setCompactFailed] = useState(false);
  const compactCommand = useCompactCommand();
  const trainer = feed.view?.training?.isRoot === true;
  const [quote, setQuote] = useState<string>();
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
  const message = {
    text,
    ...(!thread && choice),
    ...(plan && !trainer && { tools: [{ kind: 'plan' as const }] }),
    ...(attachments.fileIds.length > 0 && { files: attachments.fileIds }),
  };
  function clearSentMessage() {
    attachments.clear();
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

  const { view, draft, error } = feed;
  async function openAnswerLink(href: string) {
    const threadId = view?.thread.id ?? thread?.id;
    if (!threadId) return;
    try {
      const target = await window.desktop.openAnswerLink(href, threadId);
      if (target) {
        await openThread(
          target.threadId,
          target.seq === undefined ? undefined : { seq: target.seq },
        );
      }
    } catch {
      toast.error(t('chat.linkOpenFailed'));
    }
  }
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

  async function compact() {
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
    <ChatFrame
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
                area={dock}
                readBriefLearning={window.desktop.readBriefLearning}
                readRecordNames={readRecordNames}
                decisions={view.decisions}
                rootAgentId={view.chat.rootAgentId}
                onDecide={conversation.decide}
              />
            </Activity>
          )}
          <form
            className="flex flex-col gap-2"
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
            <ChatComposer
              toolbar={
                <ComposerToolbar
                  actions={
                    <>
                      <ComposerAddMenu
                        maxFileMb={user.maxFileMb}
                        attach={attachments.attach}
                        field={promptsOpen ? false : () => field.current}
                        disabled={sending}
                      >
                        {!trainer && (
                          <MyPromptsAction
                            onClick={() => setPromptsOpen(true)}
                          />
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
                      {!trainer && (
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
                ref={field}
                data-shell-focus="composer"
                autoFocus={target === 'composer'}
                rows={1}
                value={input}
                readOnly={sending}
                className={COMPOSER_INPUT}
                maxLength={Math.max(
                  0,
                  CHAT_MESSAGE_MAX_LENGTH - (text.length - input.trim().length),
                )}
                placeholder={t(
                  plan && !trainer
                    ? 'chat.composer.plan.placeholder'
                    : 'chat.placeholder',
                )}
                aria-label={t('chat.composer.message')}
                enterKeyHint="send"
                name="message"
                onPaste={(event) => {
                  const data = event.clipboardData;
                  if (!data.files.length || data.getData('text/plain')) return;
                  event.preventDefault();
                  attachments.attach([...data.files]);
                }}
                onChange={(event) => setInput(event.target.value)}
                onKeyDown={(event) => {
                  if (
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
              {attachments.row}
            </ChatComposer>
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
              view={view}
              draft={draft}
              quote={placeQuote}
              setStar={conversation.setStar}
              fork={fork}
              retry={conversation.retry}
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
                else if (error === 'chat.connectFailed') conversation.connect();
                else void conversation.reload();
              }}
            >
              {t('chat.loadEarlierRetry')}
            </Button>
          </div>
        )}
      </ChatFeed>
    </ChatFrame>
  );
}
