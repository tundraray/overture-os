import { FeedDocument } from './conversation-documents';
import {
  Fragment,
  useMemo,
  useState,
  type ComponentProps,
  type ReactNode,
} from 'react';
import { useLocale, useTranslations } from 'use-intl';
import {
  canForkThread,
  chatMessages,
  threadPath,
  trackerTaskPath,
  arrivingTextOf,
  documentPagePath,
  isActive,
  isComposerMessage,
  isOwnTextMessage,
  turnTimes,
} from '@overture-os/client';
import { LanguageSchema, type FileSummary } from '@overture-os/contracts';
import {
  SEARCH_MARK_CLASS,
  SEARCH_MARK_USER_BUBBLE_CLASS,
  UPPER_THIRD_CLASS,
  TurnTimeCaption,
  AnswerFooter,
  AnswerSourcesContext,
  VisualizationPlaceContext,
  AnswerLink,
  ScheduleCaption,
  SourceCaption,
  sourceCaption,
  AnswerRoot,
  MessagePillsView,
  Chip,
  RECORD_KIND_ICON,
  TEST_RUN_ICON,
  UserMessageRoot,
  UserMessageContent,
  BranchAction,
  EditableUserMessage,
  EditMessageButton,
  MessageEditField,
  ReplyError,
  HistoryMark,
  ToolProgressRow,
  ChatMessageRow,
  MessageActions,
  MessageLinkAction,
  QuoteAction,
  StarAction,
  UserText,
  actionVisibility,
  MarkdownAnswer,
  LaunchBlock,
  agentDescription,
  useOpenTarget,
  AgentStatus,
  replyFailureText,
} from '@overture-os/ui';

import { AnswerAside, type AskAside } from './ask-aside';
import { desktopVisualizationLanguage } from './visualization';
import {
  groupTurns,
  isChainStep,
  TurnActivity,
  ReasoningStep,
  type ChatRow,
} from './turn-activity';
import { CopyText, CodeHeader } from './copy-text';
import { MessageAttachments } from './attachments';
import type { createConversation, Feed } from './conversation';
import type { OpenPanelTab } from './conversation-files';
import type { AgentPageView, ConversationMatch } from '@overture-os/contracts';
import type { HistoryActions } from './history-actions';

type ThreadActions = {
  askAside?: AskAside;
  quote: (text: string) => void;
  fork: HistoryActions['fork'];
  retry: (id: string) => Promise<void>;

  setStar: ReturnType<typeof createConversation>['setStar'];
};

type MessagesProps = Pick<Feed, 'view' | 'draft' | 'reasoningTimes'> & {
  agentView?: AgentPageView;
  searchMatch?: ConversationMatch | null;
  openPanelTab: OpenPanelTab;
  openThread: (id: string, target?: { seq: number }) => Promise<void>;
} & (ThreadActions | { agentView: AgentPageView });
function Actions({
  view,
  forkable,
  message,
  quote,
  askAside,
  fork,
  setStar,
  last,
  editableSeq,
  own,
}: Pick<ThreadActions, 'fork' | 'setStar' | 'quote' | 'askAside'> & {
  view: NonNullable<Feed['view']>;
  forkable: boolean;
  message: ReturnType<typeof chatMessages>[number];
  last: boolean;
  editableSeq: number | null;
  own: boolean;
}) {
  const t = useTranslations();
  const [error, setError] = useState<string>();
  const { text, entry } = message;
  if (!entry || isActive(view.chat.status)) return null;
  const { seq } = entry;
  const { id } = view.thread;
  const boundary =
    entry.kind !== 'model_answer' || entry.content.toolCalls.length === 0;
  const starred = view.starredSeqs.includes(seq);
  async function copyLink() {
    setError(undefined);
    try {
      await window.desktop.copyMessageLink(id, seq);
      return true;
    } catch {
      setError('shell.link.copyFailed');
      return false;
    }
  }
  async function toggle() {
    setError(undefined);
    try {
      await setStar(seq, text, !starred);
    } catch {
      setError('chat.star.failed');
    }
  }
  return (
    <>
      <MessageActions className={actionVisibility(last)}>
        {text && (
          <>
            <CopyText text={text} />
            <QuoteAction getText={() => text} quote={quote} />
          </>
        )}
        {askAside && forkable && boundary && entry.kind === 'model_answer' && (
          <AnswerAside ask={askAside} seq={seq} text={text} />
        )}
        {boundary && <MessageLinkAction copy={copyLink} />}
        <EditMessageButton seq={editableSeq} forkable={forkable} />
        {own && <StarAction starred={starred} toggle={() => void toggle()} />}
        {boundary && forkable && (
          <BranchAction branch={() => fork(id, { throughSeq: seq })} />
        )}
      </MessageActions>
      {error && (
        <span role="alert" className="text-caption text-destructive">
          {t(error)}
        </span>
      )}
    </>
  );
}

export function UserMessage({
  id,
  files,
  text,
  actions,
  caption,
  selection,
  edit,
}: {
  id: string;
  files: readonly FileSummary[];
  text: string;
  actions: ReactNode;
  caption?: ReactNode;
  selection?: ReactNode;
  edit?: Pick<ComponentProps<typeof EditableUserMessage>, 'seq' | 'field'>;
}) {
  const content = (
    <UserMessageContent actions={actions}>
      {text && (
        <ChatMessageRow role="user" className={SEARCH_MARK_USER_BUBBLE_CLASS}>
          <UserText text={text} />
        </ChatMessageRow>
      )}
    </UserMessageContent>
  );
  return (
    <UserMessageRoot data-message-id={id} className={UPPER_THIRD_CLASS}>
      {caption}
      {selection}
      <MessageAttachments files={files} size="small" />
      {edit ? (
        <EditableUserMessage {...edit}>{content}</EditableUserMessage>
      ) : (
        content
      )}
    </UserMessageRoot>
  );
}

function SearchableToolRow({
  mark,
  ...props
}: ComponentProps<typeof ToolProgressRow> & {
  mark: ConversationMatch | null;
}) {
  const [open, onOpenChange] = useOpenTarget(
    mark,
    (target) => target.callId === props.callId,
  );
  return <ToolProgressRow {...props} root={{ open, onOpenChange }} />;
}

export function Messages({
  view,
  draft,
  reasoningTimes,
  agentView,
  searchMatch,
  ...props
}: MessagesProps) {
  const t = useTranslations('chat');
  const tAgents = useTranslations('agents');
  const tErrors = useTranslations('errors');
  const locale = LanguageSchema.parse(useLocale());
  const actionsProps = 'fork' in props ? props : null;
  const page = view ?? agentView ?? null;
  const status = view?.chat.status ?? agentView?.agent.status;
  const entries = page?.entries;
  const times = useMemo(() => turnTimes(entries ?? []), [entries]);
  const messages = chatMessages(page, draft, reasoningTimes);
  const lastMessage = messages.at(-1);
  const tree = view?.agents ?? agentView?.children ?? [];
  const renderMarkdown = (text: string) => (
    <MarkdownAnswer text={text} running={false} CodeHeader={CodeHeader} />
  );

  const forkable = view !== null && canForkThread(view, view.agents);
  function renderMessage(message: ChatRow) {
    const { id, entry, text, role, files } = message;
    const last = message === lastMessage;
    if (role === 'document') {
      if (!view) return null;
      const threadId = view.thread.id;
      const data = message.document;
      return (
        <AnswerRoot key={id} data-message-id={id}>
          <FeedDocument
            threadId={threadId}
            data={data}
            added={
              data.documentId === null
                ? null
                : arrivingTextOf(draft, data.documentId)
            }
            onOpen={(documentId, name, opener) =>
              props.openPanelTab(
                { kind: 'document', threadId, documentId, name },
                opener,
              )
            }
          />
        </AnswerRoot>
      );
    }
    if (role === 'reasoning') return <ReasoningStep key={id} row={message} />;
    if (role === 'tool') {
      return (
        <AnswerRoot key={id} data-call-id={id} className={SEARCH_MARK_CLASS}>
          <SearchableToolRow
            {...message.progress}
            mark={searchMatch ?? null}
            createdAt={message.createdAt}
            sources={message.sources}
            renderFile={(file) => (
              <MessageAttachments files={[file]} size="small" />
            )}
          />
        </AnswerRoot>
      );
    }
    if (role === 'agent-event') {
      const { event } = message;
      return (
        <div key={id} data-message-id={id}>
          <AgentStatus
            variant="event"
            at={entry.createdAt}
            status={event === 'stopped_with_parent' ? 'stopped' : event}
            text={
              event === 'failed'
                ? replyFailureText(
                    tErrors,
                    entry.content.reason,
                    entry.content.model,
                  )
                : tAgents(`event.${event}`)
            }
          />
        </div>
      );
    }
    if (role === 'compaction')
      return (
        <div key={id} data-message-id={id}>
          <HistoryMark event={message.event} at={entry.createdAt} />
        </div>
      );
    if (role === 'failure') {
      return (
        view &&
        actionsProps && (
          <AnswerRoot key={id} data-message-id={id}>
            <ReplyError
              reason={entry.content.reason}
              model={entry.content.model}
              isLast={last && !view.pending.length}
              retryable={view.chat.retryable}
              agentName={view.training?.agentName ?? null}
              onRetry={() => actionsProps.retry(view.thread.id)}
              runningLink={(id, children) => (
                <button
                  type="button"
                  className="underline underline-offset-2"
                  onClick={() => void props.openThread(id)}
                >
                  {children}
                </button>
              )}
            />
          </AnswerRoot>
        )
      );
    }
    const user =
      entry?.kind === 'task' || entry?.kind === 'user_message' ? entry : null;
    const custom = user
      ? {
          kind: user.kind === 'task' ? 'task' : 'user',
          schedule: user.content.schedule,
        }
      : undefined;
    const editable = isComposerMessage(custom) ? user : null;
    const actions = view && actionsProps && (
      <Actions
        {...actionsProps}
        view={view}
        forkable={forkable}
        message={message}
        last={last}
        editableSeq={editable?.seq ?? null}
        own={isOwnTextMessage({ text, custom }, view.trackerTask !== null)}
      />
    );
    if (role === 'user') {
      const caption =
        entry?.kind === 'agent_message'
          ? sourceCaption(
              t,
              locale,
              {
                kind: 'parent',
                senderDescription:
                  entry.content.agentId === agentView?.agent.parentId
                    ? agentView?.agent.parentDescription
                    : undefined,
                fromConversation:
                  entry.content.agentId ===
                  (view?.chat.rootAgentId ?? agentView?.agent.rootId),
              },
              false,
            )
          : agentView && entry?.kind === 'task'
            ? t('caption.assignment')
            : null;
      return (
        <UserMessage
          key={id}
          id={id}
          text={text}
          files={user?.content.files ?? files}
          selection={
            <>
              {user && user.content.tools.length > 0 && (
                <div className="flex max-w-full flex-wrap justify-end gap-2">
                  {user.content.tools.map((tool) =>
                    'id' in tool ? (
                      <Chip
                        key={tool.id}
                        icon={RECORD_KIND_ICON[tool.kind]}
                        name={tool.name}
                      />
                    ) : tool.kind === 'trainer' ? (
                      <Chip
                        key={tool.kind}
                        icon={TEST_RUN_ICON}
                        name={t('composer.testRun.name')}
                      />
                    ) : null,
                  )}
                </div>
              )}
              <MessagePillsView
                mentions={message.mentions}
                link={(ref, name, link) => {
                  if (ref.kind === 'document' && view) {
                    return (
                      <button
                        type="button"
                        {...link}
                        onClick={(event) =>
                          props.openPanelTab(
                            {
                              kind: 'document',
                              threadId: view.thread.id,
                              documentId: Number(ref.id),
                              name,
                            },
                            event.currentTarget,
                          )
                        }
                      >
                        {link.children}
                      </button>
                    );
                  }
                  const href =
                    ref.kind === 'conversation'
                      ? threadPath(ref.id)
                      : ref.kind === 'document'
                        ? documentPagePath(Number(ref.id))
                        : trackerTaskPath(ref.id);
                  return (
                    <AnswerLink {...link} policy={{ kind: 'new-tab', href }} />
                  );
                }}
              />
            </>
          }
          actions={actions}
          caption={
            user?.content.schedule ? (
              <ScheduleCaption
                mark={user.content.schedule}
                link={({ href, ...link }) => (
                  <AnswerLink policy={{ kind: 'new-tab', href }} {...link} />
                )}
              />
            ) : (
              caption && <SourceCaption text={caption} />
            )
          }
          edit={
            editable && view && actionsProps
              ? {
                  seq: editable.seq,
                  field: (seq) => (
                    <MessageEditField
                      seq={seq}
                      initialText={text}
                      hasFiles={files.length > 0}
                      tools={editable.content.tools}
                      mentions={message.mentions}
                      onSubmit={(body) =>
                        actionsProps.fork(view.thread.id, body)
                      }
                    />
                  ),
                }
              : undefined
          }
        />
      );
    }
    return (
      <AnswerRoot
        key={id}
        data-message-id={id}
        className={SEARCH_MARK_CLASS}
        data-answer-seq={
          actionsProps?.askAside &&
          forkable &&
          view &&
          !isActive(view.chat.status) &&
          entry?.kind === 'model_answer' &&
          !entry.content.toolCalls.length
            ? entry.seq
            : undefined
        }
      >
        {agentView &&
          entry?.kind === 'model_answer' &&
          !entry.content.toolCalls.length && (
            <SourceCaption text={t('caption.report')} />
          )}
        <ChatMessageRow role={role}>
          {text && (
            <AnswerSourcesContext value={message.sources}>
              <VisualizationPlaceContext
                value={{
                  kind: 'answer',
                  open:
                    entry && (view || agentView)
                      ? (block, opener) =>
                          props.openPanelTab(
                            {
                              kind: 'visualization',
                              source: view
                                ? { kind: 'thread', threadId: view.thread.id }
                                : {
                                    kind: 'agent',
                                    agentId: agentView!.agent.agentId,
                                  },
                              seq: entry.seq,
                              ...block,
                            },
                            opener,
                          )
                      : null,
                }}
              >
                <MarkdownAnswer
                  text={text}
                  running={entry === null}
                  CodeHeader={CodeHeader}
                  componentsByLanguage={desktopVisualizationLanguage}
                />
              </VisualizationPlaceContext>
            </AnswerSourcesContext>
          )}
        </ChatMessageRow>
        {text && (
          <AnswerFooter>
            {actions}
            {view && entry && text.trim() && (
              <TurnTimeCaption
                time={times.get(entry.seq)}
                running={isActive(view.chat.status)}
                last={last}
              />
            )}
          </AnswerFooter>
        )}
      </AnswerRoot>
    );
  }

  return groupTurns(messages).map(({ key, rows }) => {
    const steps = rows.filter(isChainStep);
    if (!steps.length) return rows.map(renderMessage);
    const last = rows.at(-1);
    const timing = rows
      .flatMap((row) => (row.entry ? (times.get(row.entry.seq) ?? []) : []))
      .at(-1);
    const end =
      last?.role === 'failure'
        ? 'failed'
        : last === lastMessage && status === 'awaiting_confirmation'
          ? 'waiting'
          : last === lastMessage && (draft || status === 'working')
            ? 'running'
            : 'done';
    return (
      <Fragment key={key}>
        <TurnActivity
          steps={steps}
          end={end}
          timing={timing}
          searchMatch={searchMatch ?? null}
        >
          {steps.map(renderMessage)}
        </TurnActivity>
        {rows.map((row) => (
          <Fragment key={row.id}>
            {!isChainStep(row) && renderMessage(row)}
            {row.role === 'tool' && row.launch && (
              <LaunchBlock
                calls={[row.launch]}
                tree={tree}
                feedAgent={
                  agentView ? agentDescription(agentView.agent, locale) : null
                }
                openAgent={(agent, opener) =>
                  props.openPanelTab({ kind: 'agent', ...agent }, opener)
                }
                renderMarkdown={renderMarkdown}
              />
            )}
            {row.role === 'tool' && row.files.length > 0 && (
              <MessageAttachments files={row.files} size="large" />
            )}
          </Fragment>
        ))}
      </Fragment>
    );
  });
}
