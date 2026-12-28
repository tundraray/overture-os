import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useLocale, useTranslations } from 'use-intl';
import { toast } from 'sonner';
import { useToastScope } from './toast-scope';
import {
  LanguageSchema,
  CHAT_MESSAGE_MAX_LENGTH,
} from '@overture-os/contracts';
import {
  isActive,
  threadRefusal,
  type PanelStore,
  type PanelTab,
} from '@overture-os/client';
import {
  AgentControlButton,
  AgentHeader,
  AgentMetaLine,
  AgentTreeSection,
  AnswerLinkContext,
  Button,
  ChatComposer,
  ChatFeed,
  ChatFrame,
  COMPOSER_INPUT,
  ComposerInterruptButton,
  ComposerToolbar,
  InheritedHistory,
  TabClosed,
  TabLoading,
  TabReloadError,
  agentControlOf,
  restartRefusalKey,
  agentDescription,
  orderAgents,
  useResource,
  type OpenAgent,
} from '@overture-os/ui';
import { createAgentFeed, initialAgentFeed } from './agent-feed';
import { FilePanelContext, type OpenPanelTab } from './conversation-files';
import { Messages, UserMessage } from './messages';
import { useSearchTarget, type FeedTarget } from './search';
import { followAnswerLink, type OpenThreadById } from './visualization';

export function AgentConversation({
  tab,
  panel,
  owner,
  openThread,
  target,
  onClose,
}: {
  tab: Extract<PanelTab, { kind: 'agent' }>;
  panel: PanelStore;
  owner: string | null;
  openThread: OpenThreadById;
  target: FeedTarget;
  onClose: () => void;
}) {
  const t = useTranslations();
  const toasterId = useToastScope();
  const locale = LanguageSchema.parse(useLocale());
  const id = tab.agentId;
  const [feed, setFeed] = useState(initialAgentFeed);
  const [conversation] = useState(() => createAgentFeed(id, setFeed));
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  const lastSend = useRef<{ text: string; key: string } | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const follow = useRef(true);
  const { view, error } = feed;
  const agent = view?.agent;
  const found =
    target &&
    target !== 'composer' &&
    'agent' in target &&
    target.agent?.agentId === id
      ? target
      : null;
  useEffect(() => conversation.activate(), [conversation]);
  useLayoutEffect(() => {
    const el = scroller.current;
    if (el && follow.current && !found) el.scrollTop = el.scrollHeight;
  }, [feed, found]);
  useSearchTarget(found, true, feed, scroller, follow, conversation);
  const open: OpenPanelTab = (item, opener) => panel.open(owner, item, opener);
  const openAgent: OpenAgent = (item, el) =>
    open({ kind: 'agent', ...item }, el);
  const title = agent ? agentDescription(agent, locale) : tab.name;
  const control =
    agent && view ? agentControlOf(agent.status, view.training) : null;
  const record = agent?.origin?.subagent === null ? agent.origin : null;
  const records = useResource(
    () => (record ? window.desktop.listRecords() : Promise.resolve([])),
    record?.recordId ?? '',
    'agent-restart',
  );
  const live = records.data?.find((row) => row.id === record?.recordId);
  const hint =
    control?.name === 'restart' && record && records.data
      ? live
        ? {
            blocked: false,
            text: t('agents.header.restartVersion', { version: live.version }),
          }
        : {
            blocked: true,
            text: t('agents.header.restartUnavailable', { kind: record.kind }),
          }
      : null;
  async function command(action: 'send' | 'interrupt' | 'stop' | 'restart') {
    if (pending.current || !view || (action === 'restart' && hint?.blocked))
      return;
    const message = text.trim();
    if (action === 'send' && !message) return;
    pending.current = true;
    setBusy(true);
    try {
      if (action === 'send') {
        const key =
          lastSend.current?.text === message
            ? lastSend.current.key
            : crypto.randomUUID();
        lastSend.current = { text: message, key };
        await window.desktop.sendAgentMessage(id, message, key);
        lastSend.current = null;
        setText('');
      } else if (action === 'interrupt')
        await window.desktop.interruptAgent(id);
      else if (action === 'stop') await window.desktop.stopAgent(id);
      else {
        const { agentId } = await window.desktop.restartAgent(id);
        panel.open(owner, { kind: 'agent', agentId, name: title });
      }
    } catch (error) {
      const refusal = threadRefusal(error);
      const reason = refusal?.reason;
      const restartKey =
        action === 'restart' && restartRefusalKey(refusal?.code);
      const key = restartKey
        ? 'agents.' + restartKey
        : reason && 'errors.refusal.' + reason;
      toast.error(
        key && t.has(key)
          ? t(key)
          : action === 'send'
            ? t('chat.sendFailed')
            : action === 'restart'
              ? t('agents.header.restartFailed')
              : t('agents.header.stopFailed'),
        { toasterId },
      );
    } finally {
      pending.current = false;
      setBusy(false);
      void conversation.reload();
    }
  }
  if (feed.gone)
    return (
      <TabClosed
        text={t('shell.panel.gone', { item: 'agent' })}
        onClose={onClose}
      />
    );
  return (
    <section
      data-slot="agent-tab"
      className="flex h-full w-full min-h-0 flex-col"
    >
      <AgentHeader agent={agent ?? null} title={title} titleRef={heading}>
        <AgentControlButton
          control={control}
          hint={hint}
          onControl={() => {
            if (control) void command(control.name);
          }}
        />
      </AgentHeader>
      {error && (
        <TabReloadError
          onRetry={() => {
            if (error === 'chat.connectFailed') conversation.connect();
            else if (error === 'chat.loadEarlierFailed')
              void conversation.earlier();
            else void conversation.reload();
          }}
        />
      )}
      {!view ? (
        !error && <TabLoading />
      ) : (
        <FilePanelContext value={{ threadId: view.agent.threadId, open }}>
          <AnswerLinkContext
            value={(href) =>
              followAnswerLink(href, view.agent.threadId, openThread).catch(
                () => {
                  toast.error(t('chat.linkOpenFailed'), { toasterId });
                },
              )
            }
          >
            <ChatFrame
              className="min-h-0 flex-1"
              viewport={
                <div
                  ref={scroller}
                  onScroll={(event) => {
                    const el = event.currentTarget;
                    follow.current =
                      el.scrollHeight - el.scrollTop - el.clientHeight < 24;
                  }}
                />
              }
              welcome={false}
              footer={
                <div>
                  <AgentTreeSection
                    agents={orderAgents(view.children)}
                    openAgent={openAgent}
                  />
                  <form
                    onSubmit={(event) => {
                      event.preventDefault();
                      void command('send');
                    }}
                  >
                    <ChatComposer
                      toolbar={
                        <ComposerToolbar
                          actions={null}
                          picker={null}
                          sendDisabled={!text.trim() || busy}
                          sendBlockedHint={false}
                          sendHint={t('chat.composer.send')}
                          interrupt={
                            isActive(view.agent.status) && (
                              <ComposerInterruptButton
                                type="button"
                                disabled={busy}
                                label={t('agents.interrupt')}
                                onClick={() => void command('interrupt')}
                              />
                            )
                          }
                        />
                      }
                    >
                      <textarea
                        data-shell-focus="agent-composer"
                        rows={1}
                        className={COMPOSER_INPUT}
                        maxLength={CHAT_MESSAGE_MAX_LENGTH}
                        readOnly={busy}
                        value={text}
                        onChange={(event) => setText(event.target.value)}
                        aria-label={t('chat.composer.message')}
                        placeholder={t('agents.composerPlaceholder', {
                          status: view.agent.status,
                        })}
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
                    </ChatComposer>
                  </form>
                </div>
              }
            >
              <AgentMetaLine
                agent={view.agent}
                trainerId={view.training?.trainingId ?? null}
                openAgent={openAgent}
              />
              {view.agent.forkedFrom && (
                <InheritedHistory agentId={id} apiClient={window.desktop} />
              )}
              {view.hasOlder && (
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => void conversation.earlier()}
                >
                  {t('chat.loadEarlier')}
                </Button>
              )}
              <ChatFeed>
                <Messages
                  agentView={view}
                  view={null}
                  draft={feed.draft}
                  reasoningTimes={feed.reasoningTimes}
                  searchMatch={found}
                  openPanelTab={open}
                  openThread={openThread}
                />
                {view.pending
                  .filter((item) => item.source === 'user')
                  .map((item) => (
                    <UserMessage
                      key={item.messageId}
                      id={item.messageId}
                      text={item.text ?? ''}
                      files={item.files}
                      actions={null}
                    />
                  ))}
              </ChatFeed>
            </ChatFrame>
          </AnswerLinkContext>
        </FilePanelContext>
      )}
    </section>
  );
}
