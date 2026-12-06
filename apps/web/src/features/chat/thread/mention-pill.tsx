'use client';

import type { FC } from 'react';
import { useAuiState, type AssistantState } from '@assistant-ui/react';
import {
  MentionRefSchema,
  type MentionKind,
  type MentionRef,
} from '@overture-os/contracts';
import {
  FileTextIcon,
  MessageSquareIcon,
  SquareCheckIcon,
  type LucideIcon,
} from 'lucide-react';
import { useTranslations } from 'next-intl';
import { z } from 'zod';
import { ShellLink } from '@/components/shell-link';
import type { MessageMention } from '@/features/chat/feed/to-feed';
import { Chip } from '@/features/library/record-label';
import { useBesideTab } from '@/lib/shell/beside-tab';
import { useShellServices } from '@/lib/shell/shell-services';
import { threadPath, trackerTaskPath } from '@/lib/shell-route';
import { cn } from 'cn';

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

const MessageMentionsSchema = z.array(
  z.object({
    ref: MentionRefSchema,
    title: z.string().nullable(),
    unavailable: z.boolean(),
  }) satisfies z.ZodType<MessageMention>,
);
const NO_MENTIONS: readonly MessageMention[] = [];

/** The raw `FeedMessageMeta.mentions` of the message: the selector returns the stored value, so it stays stable. */
const messageMentionsOf = (s: AssistantState): unknown =>
  s.message.metadata.custom['mentions'];

/** The pills of an employee's message or a task (`FeedMessageMeta.mentions`); none for any other message. */
export function useMessageMentions(): readonly MessageMention[] {
  const mentions = MessageMentionsSchema.safeParse(
    useAuiState(messageMentionsOf),
  );
  return mentions.success ? mentions.data : NO_MENTIONS;
}

const PILL_CLASS =
  'inline-flex h-7 max-w-full min-w-0 items-center gap-1.5 rounded-md px-2.5 text-sm leading-5 font-medium';
const PILL_NAME_CLASS = 'min-w-0 max-w-50 truncate max-[480px]:max-w-40';

/** Where a pill leads (UXRD MN-03): a conversation, a document's conversation, a task's page in the tracker. */
const hrefOf = (ref: MentionRef): string =>
  ref.kind === 'task'
    ? trackerTaskPath(ref.id)
    : threadPath(ref.kind === 'document' ? ref.threadId : ref.id);

/**
 * mention.md, variant «В сообщении» (UXRD MN-03, DC-6): the row of a sent message's pills over its bubble, wrapping
 * and at the right edge. A pill leads to its thing — a document opens as a tab of its conversation's panel, or, in the
 * beside conversation's tab, of the panel that tab stands in; an unavailable one is dashed text out of the Tab order,
 * its kind's word in place of a missing title.
 */
export const MessagePills: FC<{ mentions: readonly MessageMention[] }> = ({
  mentions,
}) => {
  const t = useTranslations('chat.mention');
  const { panel } = useShellServices();
  const beside = useBesideTab();
  if (mentions.length === 0) return null;
  return (
    <div className="flex max-w-full flex-wrap justify-end gap-2">
      {mentions.map(({ ref, title, unavailable }) => {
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
        if (unavailable)
          return (
            <span
              key={mentionKey(ref)}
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
          <ShellLink
            key={mentionKey(ref)}
            href={hrefOf(ref)}
            title={`${name} · ${kind}`}
            aria-label={t('link', { kind, name })}
            onClick={(event) => {
              if (ref.kind !== 'document') return;
              // Inside the beside conversation's tab the document opens beside it, in the panel it stands in, and the
              // tab stays on its conversation.
              if (beside !== null) event.preventDefault();
              panel.open(
                beside === null ? ref.threadId : panel.getState().threadId,
                {
                  kind: 'document',
                  threadId: ref.threadId,
                  documentId: Number(ref.id),
                  name,
                },
                event.currentTarget,
              );
            }}
            className={cn(
              PILL_CLASS,
              'bg-muted text-foreground hover:bg-state-hover focus-visible:ring-ring outline-none focus-visible:ring-2 [&>svg]:text-muted-foreground',
            )}
          >
            {content}
          </ShellLink>
        );
      })}
    </div>
  );
};
