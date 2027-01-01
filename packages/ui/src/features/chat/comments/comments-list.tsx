'use client';

import type { ReactNode } from 'react';
import { useTranslations } from 'use-intl';

import { Button, Segments, Skeleton } from '../../../elements';

import { CommentCard, Quote } from './comment-card';
import { CommentForm } from './comment-form';
import type { Comments } from './use-comments';

/** The comments of a document: the filter, the comment being written and the cards in the order of their phrases. */
export function CommentsList({
  comments,
  handTo,
  onQuote,
  onCancelNew,
}: {
  comments: Comments;
  /** The conversation the owner hands comments to; null — it is deleted, or the viewer is not the owner. */
  handTo: string | null;
  /** Shows the phrase of a comment in the text. */
  onQuote: (id: string, focus: boolean) => void;
  /** The comment being written is given up. */
  onCancelNew: () => void;
}) {
  const t = useTranslations('agents.documents.comments');
  const { resource, shown, filter, draft, listRef } = comments;

  const commentsBody = (): ReactNode => {
    if (resource.status === 'loading') {
      return (
        <div role="status" aria-busy className="flex flex-col gap-2">
          <span className="sr-only">{t('loading')}</span>
          <Skeleton aria-hidden className="h-28 w-full rounded-lg" />
          <Skeleton aria-hidden className="h-28 w-full rounded-lg" />
        </div>
      );
    }
    if (resource.status === 'error') {
      return (
        <div role="alert" className="flex flex-col items-start gap-2 text-ui">
          {t('loadError')}
          <Button variant="outline" size="sm" onClick={resource.reload}>
            {t('retry')}
          </Button>
        </div>
      );
    }
    if (shown.length === 0) {
      return (
        draft === null && (
          <p className="text-muted-foreground text-body">
            {t(filter === 'open' ? 'empty' : 'emptyResolved')}
          </p>
        )
      );
    }

    return (
      <ul className="flex flex-col gap-2">
        {shown.map((comment) => (
          <li key={comment.id}>
            <CommentCard
              comment={comment}
              comments={comments}
              handTo={handTo}
              onQuote={(focus) => onQuote(comment.id, focus)}
            />
          </li>
        ))}
      </ul>
    );
  };

  return (
    <section
      ref={listRef}
      aria-label={t('title')}
      className="flex min-w-0 flex-col gap-3"
    >
      <h2 tabIndex={-1} className="text-heading font-semibold outline-none">
        {t('title')}
      </h2>
      {resource.data !== undefined && resource.status === 'ready' && (
        <Segments
          aria-label={t('filter')}
          items={[
            {
              value: 'open',
              label: t('open', { count: comments.openCount }),
            },
            {
              value: 'resolved',
              label: t('resolved', { count: comments.resolvedCount }),
            },
          ]}
          value={filter}
          onChange={comments.setFilter}
          className="flex flex-wrap gap-1"
          segmentClassName="h-7 px-2 max-md:h-9 touch:h-9"
        />
      )}
      {draft !== null && (
        <div className="bg-card rounded-lg border p-3">
          <CommentForm
            key={`${draft.documentUpdatedAt}:${draft.place.position}:${draft.place.quote.length}`}
            label={t('field')}
            quote={<Quote>{draft.place.quote}</Quote>}
            text={comments.draftText}
            onText={comments.setDraftText}
            stale={draft.stale}
            onSend={comments.sendNew}
            onCancel={onCancelNew}
          />
        </div>
      )}
      {commentsBody()}
    </section>
  );
}
