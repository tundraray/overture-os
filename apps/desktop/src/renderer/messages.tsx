import { useMemo, useState, type ComponentProps, type ReactNode } from 'react';
import { useLocale, useTranslations } from 'use-intl';
import {
  canForkThread,
  chatMessages,
  isActive,
  isComposerMessage,
  isOwnTextMessage,
  turnTimes,
} from '@overture-os/client';
import { LanguageSchema, type FileSummary } from '@overture-os/contracts';
import {
  ACTION_BUTTON_CLASS,
  SEARCH_MARK_CLASS,
  SEARCH_MARK_USER_BUBBLE_CLASS,
  UPPER_THIRD_CLASS,
  TurnTimeCaption,
  AnswerFooter,
  AnswerSourcesContext,
  AnswerLink,
  ScheduleCaption,
  SourceCaption,
  sourceCaption,
  AnswerRoot,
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
  CopyAction,
  MessageActions,
  MessageLinkAction,
  QuoteAction,
  StarAction,
  UserText,
  actionVisibility,
  useCopyFeedback,
  CodeHeading,
  MarkdownAnswer,
} from '@overture-os/ui';

import { MessageAttachments } from './attachments';
import type { createConversation, Feed } from './conversation';
import type { HistoryActions } from './history-actions';

type MessagesProps = Pick<Feed, 'view' | 'draft'> & {
  quote: (text: string) => void;
  fork: HistoryActions['fork'];
  retry: (id: string) => Promise<void>;
  openThread: (id: string, target?: { seq: number }) => Promise<void>;
  setStar: ReturnType<typeof createConversation>['setStar'];
};

function CopyText({ text, className }: { text: string; className?: string }) {
  const t = useTranslations('common');
  const { copied, showCopied } = useCopyFeedback();
  const [failed, setFailed] = useState(false);
  async function copy() {
    setFailed(false);
    try {
      await window.desktop.copyText(text);
      showCopied();
    } catch {
      setFailed(true);
    }
  }
  return (
    <>
      <CopyAction
        copied={copied}
        onCopy={() => void copy()}
        className={className}
      />
      {failed && (
        <span role="alert" className="text-caption text-destructive">
          {t('copyFailed')}
        </span>
      )}
    </>
  );
}

function CodeHeader({
  language,
  code,
}: {
  language: string | undefined;
  code: string;
}) {
  return (
    <CodeHeading language={language}>
      <CopyText text={code} className={ACTION_BUTTON_CLASS} />
    </CodeHeading>
  );
}

function Actions({
  view,
  forkable,
  message,
  quote,
  fork,
  setStar,
  last,
  editableSeq,
  own,
}: Pick<MessagesProps, 'fork' | 'setStar' | 'quote'> & {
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
  edit,
}: {
  id: string;
  files: readonly FileSummary[];
  text: string;
  actions: ReactNode;
  caption?: ReactNode;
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
      <MessageAttachments files={files} size="small" />
      {edit ? (
        <EditableUserMessage {...edit}>{content}</EditableUserMessage>
      ) : (
        content
      )}
    </UserMessageRoot>
  );
}

export function Messages({ view, draft, ...props }: MessagesProps) {
  const t = useTranslations('chat');
  const locale = LanguageSchema.parse(useLocale());
  const entries = view?.entries;
  const times = useMemo(() => turnTimes(entries ?? []), [entries]);
  const messages = chatMessages(view, draft);
  const forkable = view !== null && canForkThread(view, view.agents);
  return messages.map((message, index) => {
    const { id, entry, text, role, files } = message;
    const last = index === messages.length - 1;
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
          {files.length > 0 && (
            <MessageAttachments files={files} size="large" />
          )}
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
      <AnswerRoot key={id} data-message-id={id} className={SEARCH_MARK_CLASS}>
        <ChatMessageRow role={role}>
          {text && (
            <AnswerSourcesContext value={message.sources}>
              <MarkdownAnswer
                text={text}
                running={entry === null}
                CodeHeader={CodeHeader}
              />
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
  });
}
