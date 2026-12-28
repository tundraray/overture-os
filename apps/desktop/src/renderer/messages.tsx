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
} from '@overture-os/ui';

import { AnswerAside, type AskAside } from './ask-aside';
import {
  desktopVisualizationLanguage,
  type OpenVisualizationTab,
} from './visualization';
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
import type { HistoryActions } from './history-actions';

type MessagesProps = Pick<Feed, 'view' | 'draft' | 'reasoningTimes'> & {
  askAside?: AskAside;
  openVisualization: OpenVisualizationTab;
  quote: (text: string) => void;
  fork: HistoryActions['fork'];
  retry: (id: string) => Promise<void>;
  openThread: (id: string, target?: { seq: number }) => Promise<void>;
  setStar: ReturnType<typeof createConversation>['setStar'];
};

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
}: Pick<MessagesProps, 'fork' | 'setStar' | 'quote' | 'askAside'> & {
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

export function Messages({
  view,
  draft,
  reasoningTimes,
  ...props
}: MessagesProps) {
  const t = useTranslations('chat');
  const locale = LanguageSchema.parse(useLocale());
  const entries = view?.entries;
  const times = useMemo(() => turnTimes(entries ?? []), [entries]);
  const messages = chatMessages(view, draft, reasoningTimes);
  const lastMessage = messages.at(-1);
  const forkable = view !== null && canForkThread(view, view.agents);
  function renderMessage(message: ChatRow) {
    const { id, entry, text, role, files } = message;
    const last = message === lastMessage;
    if (role === 'reasoning') return <ReasoningStep key={id} row={message} />;
    if (role === 'tool') {
      return (
        <AnswerRoot key={id} data-call-id={id}>
          <ToolProgressRow
            {...message.progress}
            createdAt={message.createdAt}
            sources={message.sources}
            renderFile={(file) => (
              <MessageAttachments files={[file]} size="small" />
            )}
          />
        </AnswerRoot>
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
        view && (
          <AnswerRoot key={id} data-message-id={id}>
            <ReplyError
              reason={entry.content.reason}
              model={entry.content.model}
              isLast={last && !view.pending.length}
              retryable={view.chat.retryable}
              agentName={view.training?.agentName ?? null}
              onRetry={() => props.retry(view.thread.id)}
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
    const actions = view && (
      <Actions
        {...props}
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
                fromConversation:
                  entry.content.agentId === view?.chat.rootAgentId,
              },
              false,
            )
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
                link={(ref, _name, link) => {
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
            editable && view
              ? {
                  seq: editable.seq,
                  field: (seq) => (
                    <MessageEditField
                      seq={seq}
                      initialText={text}
                      hasFiles={files.length > 0}
                      tools={editable.content.tools}
                      mentions={message.mentions}
                      onSubmit={(body) => props.fork(view.thread.id, body)}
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
          props.askAside &&
          forkable &&
          view &&
          !isActive(view.chat.status) &&
          entry?.kind === 'model_answer' &&
          !entry.content.toolCalls.length
            ? entry.seq
            : undefined
        }
      >
        <ChatMessageRow role={role}>
          {text && (
            <AnswerSourcesContext value={message.sources}>
              <VisualizationPlaceContext
                value={{
                  kind: 'answer',
                  open:
                    entry && view
                      ? (block, opener) =>
                          props.openVisualization(
                            {
                              kind: 'visualization',
                              source: {
                                kind: 'thread',
                                threadId: view.thread.id,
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
        : last === lastMessage && view?.chat.status === 'awaiting_confirmation'
          ? 'waiting'
          : last === lastMessage && (draft || view?.chat.status === 'working')
            ? 'running'
            : 'done';
    return (
      <Fragment key={key}>
        <TurnActivity steps={steps} end={end} timing={timing}>
          {steps.map(renderMessage)}
        </TurnActivity>
        {rows.map((row) => (
          <Fragment key={row.id}>
            {!isChainStep(row) && renderMessage(row)}
            {row.role === 'tool' && row.files.length > 0 && (
              <MessageAttachments files={row.files} size="large" />
            )}
          </Fragment>
        ))}
      </Fragment>
    );
  });
}
