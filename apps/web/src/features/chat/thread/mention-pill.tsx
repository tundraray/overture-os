'use client';

import type { MentionKind, MentionRef } from '@overture-os/contracts';
import {
  FileTextIcon,
  MessageSquareIcon,
  SquareCheckIcon,
  type LucideIcon,
} from 'lucide-react';
import { useTranslations } from 'next-intl';
import type { Pill } from '@/features/chat/composer-seed';
import { Chip } from '@/features/library/record-label';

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
 * below 480 px; only its «✕» acts.
 */
export function FieldPill({
  pill,
  onRemove,
}: {
  pill: Pill;
  onRemove: () => void;
}) {
  const t = useTranslations('chat.mention');
  const kind = t('kind', { kind: pill.ref.kind });
  return (
    <Chip
      icon={MENTION_KIND_ICON[pill.ref.kind]}
      name={pill.title}
      title={`${pill.title} · ${kind}`}
      label={t('pill', { kind, name: pill.title })}
      removeLabel={t('remove', { name: pill.title })}
      nameClassName="max-w-50 max-[480px]:max-w-40"
      onRemove={onRemove}
    />
  );
}
