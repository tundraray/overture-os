'use client';
import { useTranslations } from 'use-intl';
import {
  FileTextIcon,
  MessageSquareIcon,
  SquareCheckIcon,
  type LucideIcon,
} from 'lucide-react';
import type { MentionKind, MentionRef } from '@overture-os/contracts';
import { Chip } from './chip';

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
