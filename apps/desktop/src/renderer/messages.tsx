import { useMemo, useState, type ReactNode } from 'react';
import { useTranslations } from 'use-intl';
import {
  canForkThread,
  chatMessages,
  isActive,
  isOwnTextMessage,
  turnTimes,
} from '@overture-os/client';
import type { FileSummary, ThreadSummary } from '@overture-os/contracts';
import {
  ACTION_BUTTON_CLASS,
  TurnTimeCaption,
  AnswerFooter,
  AnswerRoot,
  UserMessageRoot,
  UserMessageContent,
  BranchAction,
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

type MessagesProps = Pick<Feed, 'view' | 'draft'> & {
  quote: (text: string) => void;
  open: (thread: ThreadSummary) => void;
  reloadHistory: () => Promise<void>;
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
  open,
  reloadHistory,
  setStar,
  last,
}: Omit<MessagesProps, 'view' | 'draft'> & {
  view: NonNullable<Feed['view']>;
  forkable: boolean;
  message: ReturnType<typeof chatMessages>[number];
  last: boolean;
}) {
  const t = useTranslations();
  const [error, setError] = useState<string>();
  const { text, entry } = message;
  if (!entry || isActive(view.chat.status)) return null;
  const { seq } = entry;
  const { id } = view.thread;
  const boundary =
    entry.kind !== 'model_answer' || entry.content.toolCalls.length === 0;
  const own =
    (entry.kind === 'task' || entry.kind === 'user_message') &&
    isOwnTextMessage(
      {
        text,
        custom: {
          kind: entry.kind === 'task' ? 'task' : 'user',
          schedule: entry.content.schedule,
        },
      },
      view.trackerTask !== null,
    );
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
  async function branch() {
    setError(undefined);
    try {
      const next = await window.desktop.forkThread(id, { throughSeq: seq });
      open(next);
      void reloadHistory();
    } catch {
      setError('errors.fork.failed');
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
        {own && <StarAction starred={starred} toggle={() => void toggle()} />}
        {boundary && forkable && <BranchAction branch={branch} />}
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
}: {
  id: string;
  files: readonly FileSummary[];
  text: string;
  actions: ReactNode;
}) {
  return (
    <UserMessageRoot data-message-id={id}>
      <MessageAttachments files={files} size="small" />
      <UserMessageContent actions={actions}>
        {text && (
          <ChatMessageRow role="user">
            <UserText text={text} />
          </ChatMessageRow>
        )}
      </UserMessageContent>
    </UserMessageRoot>
  );
}

export function Messages({ view, draft, ...props }: MessagesProps) {
  const entries = view?.entries;
  const times = useMemo(() => turnTimes(entries ?? []), [entries]);
  const messages = chatMessages(view, draft);
  const forkable = view !== null && canForkThread(view, view.agents);
  return messages.map((message, index) => {
    const { id, entry, text, role, files } = message;
    const last = index === messages.length - 1;
    const actions = view && (
      <Actions
        {...props}
        view={view}
        forkable={forkable}
        message={message}
        last={last}
      />
    );
    if (role === 'user')
      return (
        <UserMessage
          key={id}
          id={id}
          text={text}
          files={files}
          actions={actions}
        />
      );
    return (
      <AnswerRoot key={id} data-message-id={id}>
        <ChatMessageRow role={role}>
          {text && (
            <MarkdownAnswer
              text={text}
              running={entry === null}
              CodeHeader={CodeHeader}
            />
          )}
          {files.length > 0 && (
            <div className="flex flex-col items-start gap-2">
              {files.map((file) => (
                <MessageAttachments key={file.id} files={[file]} size="large" />
              ))}
            </div>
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
