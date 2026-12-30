'use client';

import { threadPath } from '@overture-os/contracts';
import { useEffect, useRef, useState, type MouseEvent } from 'react';
import { LoaderCircle, MoreHorizontalIcon, Unlink } from 'lucide-react';
import { useFormatter, useTranslations } from 'use-intl';
import type { CommentReply, DocumentComment } from '@overture-os/contracts';

import { Button } from '../../../button';
import { cn } from '../../../utils';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '../../../dropdown-menu';
import { formatListTime } from '../../../formats';
import { ShellLink } from '../../../shell-link';
import { ConfirmDialog } from '../../../confirm-dialog';
import { FormError } from '../../../form-feedback';
import { CommentForm } from './comment-form';
import type { Comments } from './use-comments';

const ACTION = 'max-md:h-9 touch:h-9';

/** The phrase a comment is about, as it was; `whole` — not cut after three lines. */
export function Quote({
  whole = false,
  children,
}: {
  whole?: boolean;
  children: string;
}) {
  return (
    <span
      className={cn(
        'text-muted-foreground block border-s-2 ps-3 text-caption break-words whitespace-pre-line',
        !whole && 'line-clamp-3',
      )}
    >
      {children}
    </span>
  );
}

/** One comment with its replies and what the viewer may do with it. */
export function CommentCard({
  comment,
  comments,
  handTo,
  onQuote,
}: {
  comment: DocumentComment;
  comments: Comments;
  /** The conversation the owner hands comments to; null — it is deleted, or the viewer is not the owner. */
  handTo: string | null;
  /** Shows the phrase in the text; `focus`: the quote was pressed by a keyboard, so focus goes there too. */
  onQuote: (focus: boolean) => void;
}) {
  const t = useTranslations('agents.documents.comments');
  const format = useFormatter();
  const ref = useRef<HTMLElement>(null);
  const [replying, setReplying] = useState(false);
  const [replyText, setReplyText] = useState('');
  const [pending, setPending] = useState<'resolve' | 'hand' | null>(null);
  const [failed, setFailed] = useState<'actionFailed' | 'handFailed' | null>(
    null,
  );
  const replyRef = useRef<HTMLButtonElement>(null);
  const { id, quote, author, text, resolvedAt, handedAt } = comment;
  const selected = comments.selectedId === id;
  const open = resolvedAt === null;
  const gone = author === null || text === null;
  const lost = comments.isLost(id);
  // The owner sees every word that «Hand to agent» sends.
  const phrase = <Quote whole={open && handTo !== null}>{quote}</Quote>;

  useEffect(() => {
    if (selected) ref.current?.scrollIntoView({ block: 'nearest' });
  }, [selected]);

  async function act(
    kind: 'resolve' | 'hand',
    run: () => Promise<void>,
  ): Promise<void> {
    if (pending !== null) return;
    setPending(kind);
    setFailed(null);
    try {
      await run();
    } catch {
      // The refusal is logged where it is sent.
      setFailed(kind === 'hand' ? 'handFailed' : 'actionFailed');
    }
    setPending(null);
  }
  const closeReply = (): void => {
    setReplying(false);
    setReplyText('');
    replyRef.current?.focus();
  };

  return (
    <article
      ref={ref}
      tabIndex={-1}
      data-comment-id={id}
      aria-current={selected || undefined}
      aria-label={
        gone
          ? t('deleted')
          : t('name', {
              author: author.name,
              time: formatListTime(format, comment.createdAt),
              quote: quote.slice(0, 40),
            })
      }
      className={cn(
        'bg-card focus-visible:ring-ring flex flex-col gap-2 rounded-lg border p-3 outline-none focus-visible:ring-2',
        selected && 'bg-state-active',
      )}
    >
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          {lost ? (
            <>
              <p className="text-muted-foreground mb-1 flex items-center gap-1 text-caption">
                <Unlink aria-hidden className="size-3.5 shrink-0" />
                {t('lost')}
              </p>
              {phrase}
            </>
          ) : (
            <button
              type="button"
              className="w-full rounded-sm text-start"
              onClick={(event: MouseEvent) => {
                if (open) comments.select(id);
                onQuote(event.detail === 0);
              }}
            >
              {phrase}
            </button>
          )}
        </div>
        {!gone && comment.canDelete && (
          <DeleteMenu
            title={t('deleteTitle')}
            onDelete={() => comments.remove(id)}
          />
        )}
      </div>
      {gone ? (
        <p className="text-muted-foreground text-ui">{t('deleted')}</p>
      ) : (
        <Words author={author.name} at={comment.createdAt} text={text} />
      )}
      {comment.replies.length > 0 && (
        <ul className="flex flex-col gap-2 ps-4">
          {comment.replies.map((reply) => (
            <Reply
              key={reply.id}
              reply={reply}
              onDelete={() => comments.remove(id, reply.id)}
            />
          ))}
        </ul>
      )}
      {replying && open && (
        <div className="ps-4">
          <CommentForm
            label={t('replyField')}
            text={replyText}
            onText={setReplyText}
            onSend={async (typed) => {
              const refusal = await comments.reply(id, typed);
              if (refusal === null) {
                setReplying(false);
                setReplyText('');
              }
              return refusal;
            }}
            onCancel={closeReply}
          />
        </div>
      )}
      {handTo !== null && handedAt != null && (
        <p className="text-muted-foreground flex flex-wrap gap-x-2 text-caption">
          {t('handed', { time: formatListTime(format, handedAt) })}
          <ShellLink
            href={threadPath(handTo)}
            className="text-foreground underline"
          >
            {t('toConversation')}
          </ShellLink>
        </p>
      )}
      <div className="-ms-2 flex flex-wrap gap-1">
        {open && !replying && (
          <Button
            ref={replyRef}
            variant="ghost"
            size="sm"
            className={ACTION}
            onClick={() => setReplying(true)}
          >
            {t('reply')}
          </Button>
        )}
        <Button
          variant="ghost"
          size="sm"
          className={ACTION}
          aria-busy={pending === 'resolve' || undefined}
          onClick={() =>
            void act('resolve', () => comments.setResolved(id, open))
          }
        >
          {pending === 'resolve' && (
            <LoaderCircle aria-hidden className="animate-spin" />
          )}
          {t(open ? 'resolve' : 'reopen')}
        </Button>
        {handTo !== null && open && !gone && handedAt == null && (
          <Button
            variant="ghost"
            size="sm"
            className={ACTION}
            aria-busy={pending === 'hand' || undefined}
            onClick={() => void act('hand', () => comments.hand(id))}
          >
            {pending === 'hand' && (
              <LoaderCircle aria-hidden className="animate-spin" />
            )}
            {t('hand')}
          </Button>
        )}
      </div>
      {failed !== null && (
        <p role="alert" className="text-destructive text-caption">
          {t(failed)}
        </p>
      )}
    </article>
  );
}

function Reply({
  reply: { author, text, createdAt, canDelete },
  onDelete,
}: {
  reply: CommentReply;
  onDelete: () => Promise<void>;
}) {
  const t = useTranslations('agents.documents.comments');
  return (
    <li className="flex items-start gap-2">
      <div className="min-w-0 flex-1">
        <Words author={author.name} at={createdAt} text={text} />
      </div>
      {canDelete && (
        <DeleteMenu title={t('deleteReplyTitle')} onDelete={onDelete} />
      )}
    </li>
  );
}

/** Who wrote it, when, and the words as typed. */
function Words({
  author,
  at,
  text,
}: {
  author: string;
  at: string;
  text: string;
}) {
  const format = useFormatter();
  return (
    <div className="flex flex-col gap-0.5">
      <p className="text-ui">
        <span className="font-medium">{author}</span>
        <span className="text-muted-foreground text-caption">
          {` · ${formatListTime(format, at)}`}
        </span>
      </p>
      <p className="text-body break-words whitespace-pre-wrap">{text}</p>
    </div>
  );
}

/** «⋯» with «Delete», asked about first. */
function DeleteMenu({
  title,
  onDelete,
}: {
  title: string;
  onDelete: () => Promise<void>;
}) {
  const t = useTranslations('agents.documents.comments');
  const [asking, setAsking] = useState(false);
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger
          render={
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label={t('actions')}
              className="text-muted-foreground -my-1 shrink-0 touch:size-9"
            />
          }
        >
          <MoreHorizontalIcon aria-hidden />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-auto min-w-36">
          <DropdownMenuItem
            variant="destructive"
            onClick={() => setAsking(true)}
          >
            {t('delete')}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <ConfirmDialog
        open={asking}
        onOpenChange={setAsking}
        title={title}
        body={t('deleteBody')}
        confirmLabel={t('delete')}
        onConfirm={onDelete}
        // The refusal is logged where it is sent.
        renderError={() => <FormError>{t('actionFailed')}</FormError>}
      />
    </>
  );
}
