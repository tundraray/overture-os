'use client';

import {
  FileTextIcon,
  MessageSquareIcon,
  SquareCheckIcon,
  type LucideIcon,
} from 'lucide-react';
import { Fragment, type ReactNode } from 'react';
import { useTranslations } from 'use-intl';

import type { MessageMention } from '@overture-os/client';
import type { MentionKind, MentionRef } from '@overture-os/contracts';

import { Chip } from './chip';
import { cn } from './utils';

/** mention.md, Anatomy: the kind's icon of a list row and a pill. */
export const MENTION_KIND_ICON: Record<MentionKind, LucideIcon> = {
  conversation: MessageSquareIcon,
  document: FileTextIcon,
  task: SquareCheckIcon,
};

/** A React key of a mentioned thing: a document's number is unique only within its conversation. */
export const mentionKey = (ref: MentionRef): string =>
  ref.kind === 'document'
    ? `${ref.kind}:${ref.threadId}:${ref.id}`
    : `${ref.kind}:${ref.id}`;

/**
 * mention.md, variant «В поле» (UXRD MN-02): a pill after the chip, sized as the chip, its name at most 200 px — 160 px
 * below 480 px; only its «✕» acts. A mention without a title (the edit field's, DC-6) reads by its kind's word.
 */
export function FieldPill({
  pill,
  onRemove,
}: {
  pill: { ref: MentionRef; title: string | null };
  onRemove: () => void;
}) {
  const t = useTranslations('chat.mention');
  const kind = t('kind', { kind: pill.ref.kind });
  const name = pill.title ?? kind;
  return (
    <Chip
      icon={MENTION_KIND_ICON[pill.ref.kind]}
      name={name}
      title={`${name} · ${kind}`}
      label={t('pill', { kind, name })}
      removeLabel={t('remove', { name })}
      nameClassName="max-w-50 max-[480px]:max-w-40"
      onRemove={onRemove}
    />
  );
}

const PILL_CLASS =
  'inline-flex h-7 max-w-full min-w-0 items-center gap-1.5 rounded-md px-2.5 text-ui font-medium';
const PILL_NAME_CLASS = 'min-w-0 max-w-50 truncate max-[480px]:max-w-40';

export function MessagePillsView({
  mentions,
  link,
}: {
  mentions: readonly MessageMention[];
  link: (
    ref: MentionRef,
    name: string,
    props: {
      title: string;
      'aria-label': string;
      className: string;
      children: ReactNode;
    },
  ) => ReactNode;
}) {
  const t = useTranslations('chat.mention');
  if (mentions.length === 0) return null;
  return (
    <div className="flex max-w-full flex-wrap justify-end gap-2">
      {mentions.map(({ ref, title, unavailable }, index) => {
        const Icon = MENTION_KIND_ICON[ref.kind];
        const kind = t('kind', { kind: ref.kind });
        const name = title ?? kind;
        const content = (
          <>
            <Icon aria-hidden className="size-3.5 shrink-0" />
            <span aria-hidden className={PILL_NAME_CLASS}>
              {name}
            </span>
          </>
        );
        if (unavailable || ref.id === null)
          return (
            <span
              key={ref.id === null ? index : mentionKey(ref)}
              title={t('unavailable')}
              className={cn(
                PILL_CLASS,
                'border-border text-muted-foreground border border-dashed',
              )}
            >
              {content}
              <span className="sr-only">
                {t('unavailableLink', { kind, name })}
              </span>
            </span>
          );
        return (
          <Fragment key={mentionKey(ref)}>
            {link(ref, name, {
              title: `${name} · ${kind}`,
              'aria-label': t('link', { kind, name }),
              className: cn(
                PILL_CLASS,
                'bg-muted text-foreground hover:bg-state-hover focus-visible:ring-ring outline-none focus-visible:ring-2 [&>svg]:text-muted-foreground',
              ),
              children: content,
            })}
          </Fragment>
        );
      })}
    </div>
  );
}
