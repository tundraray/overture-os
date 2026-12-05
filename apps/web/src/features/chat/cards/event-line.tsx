'use client';

import { useEffect, useState } from 'react';
import type {
  AgentStatus as AgentStatusValue,
  HistoryEvent,
  MyModel,
} from '@overture-os/contracts';
import { useFormatter, useTranslations } from 'next-intl';
import {
  ArchiveXIcon,
  FileTextIcon,
  FileUpIcon,
  FlaskConical,
  FoldVerticalIcon,
  GitBranchIcon,
  HistoryIcon,
  type LucideIcon,
} from 'lucide-react';
import { AgentStatus, StatusGlyph } from '@/components/agent-status';
import { ShellLink } from '@/components/shell-link';
import { accessApi } from '@/features/admin/access-api';
import {
  quotaFailureAnnouncement,
  quotaFailureText,
  quotaRowOf,
} from '@/features/admin/access-texts';
import {
  failureReasonText,
  formatModel,
  isProviderFailureReason,
  providerFailureHint,
  providerFailureText,
  type ModelNames,
  type ProviderFailureReason,
} from '@/lib/agent-format';
import { describeApiError } from '@/lib/api/api-request';
import { formatListTime } from '@/i18n/formats';
import { useFeedSelector } from '@/features/chat/feed/feed-context';
import type {
  EventPartData,
  AnswerRefusedPartData,
  TrainingRoundPartData,
} from '@/features/chat/feed/to-feed';
import { useRecommendationText } from '@/features/chat/cards/training-card';
import { logger } from '@/lib/logger';
import { threadPath } from '@/lib/shell-route';
import { cn } from '@/lib/utils';

/** Events that mark a moment rather than a status. */
type MarkEvent = 'continued' | 'compacted' | 'compaction_failed';
type StatusEvent = Exclude<HistoryEvent, MarkEvent | 'forked'>;

/** The status an event leaves the agent in: the icon and colour of its line. */
const EVENT_STATUS: Record<StatusEvent, AgentStatusValue> = {
  interrupted: 'interrupted',
  stopped: 'stopped',
  stopped_with_parent: 'stopped',
  failed: 'failed',
};

/**
 * Lines that mark a moment rather than a status: a static muted icon, so a past "Continued with history"
 * does not spin in the feed after the agent has finished.
 */
const MARK_ICON: Record<MarkEvent, LucideIcon> = {
  continued: HistoryIcon,
  compacted: FoldVerticalIcon,
  compaction_failed: ArchiveXIcon,
};

/**
 * A status change without a model reply (UXRD MC-14): the event-line variant of `AgentStatus`. A failure reason
 * MC-14 does not name reads "Failed: platform error" with its code as the hint (KD-6).
 */
export function EventLine({ data }: { data: EventPartData }) {
  const { event, reason, createdAt } = data;
  const t = useTranslations('errors');
  const tAgents = useTranslations('agents');

  if (event === 'forked') return <ForkDivider at={createdAt} />;

  if (
    event === 'continued' ||
    event === 'compacted' ||
    event === 'compaction_failed'
  ) {
    return (
      <MarkLine
        Icon={MARK_ICON[event]}
        text={tAgents(`event.${event}`)}
        at={createdAt}
      />
    );
  }

  if (event === 'failed' && reason === 'quota_exhausted')
    return <QuotaFailureLine data={data} />;

  if (event === 'failed' && isProviderFailureReason(reason))
    return <ProviderFailureLine data={data} reason={reason} />;

  if (event === 'failed') {
    const { text, hint } = failureReasonText(t, reason);
    return (
      <AgentStatus
        variant="event"
        status="failed"
        text={t('failedEvent', { reason: text })}
        at={createdAt}
        hint={hint}
      />
    );
  }

  return (
    <AgentStatus
      variant="event"
      status={EVENT_STATUS[event]}
      text={tAgents(`event.${event}`)}
      at={createdAt}
    />
  );
}

const DIVIDER_CLASS = 'flex min-h-5 w-full items-center gap-3';
// Below 640 px the text wraps to two lines, and the lines go (feed-divider.md, wrapping).
const DIVIDER_LINE = 'bg-border-seam h-px min-w-4 flex-1 max-sm:hidden';

/**
 * FK-03 (feed-divider.md, MC-19): "Forked from “{title}” · {time}" with the source as a link, or the deleted
 * source without one; the lines at the sides are decorative and give way when the text wraps. A history from an
 * export file (`threadId: null`) reads "Imported from file" with the import icon of its list row, without a link
 * (history-organisation MC-17).
 */
function ForkDivider({ at }: { at: string }) {
  const t = useTranslations('agents.fork');
  const format = useFormatter();
  const forkedFrom = useFeedSelector(
    (state) =>
      state.view?.kind === 'thread' ? state.view.thread.forkedFrom : null,
    null,
  );
  const imported = forkedFrom !== null && forkedFrom.threadId === null;
  const sourceId = forkedFrom?.threadId ?? null;
  const sourceTitle = forkedFrom?.title ?? null;
  const Icon = imported ? FileUpIcon : GitBranchIcon;
  return (
    <div data-slot="feed-divider" className={DIVIDER_CLASS}>
      <span aria-hidden className={DIVIDER_LINE} />
      <p className="text-muted-foreground max-w-full text-center text-xs leading-4 font-medium">
        <Icon aria-hidden className="me-1 inline size-3.5 align-[-2px]" />
        {imported
          ? t('imported')
          : sourceId === null || sourceTitle === null
            ? t('fromDeleted')
            : t.rich('from', {
                title: sourceTitle,
                link: (chunks) => (
                  <ShellLink
                    href={threadPath(sourceId)}
                    className="rounded-sm underline-offset-2 hover:underline"
                  >
                    {chunks}
                  </ShellLink>
                ),
              })}
        {' · '}
        <time dateTime={at} className="tabular-nums">
          {formatListTime(format, at)}
        </time>
      </p>
      <span aria-hidden className={DIVIDER_LINE} />
    </div>
  );
}

/**
 * IM-10 (feed-divider.md; MC-11): "New messages" and one line to the column's edge before the first unread message, without
 * icon, link or time. `className` adds the feed's scroll margin: the conversation opens on it.
 */
export function NewDivider({ className }: { className?: string }) {
  const t = useTranslations('chat');
  return (
    <div
      data-slot="feed-divider"
      data-variant="new"
      className={cn(DIVIDER_CLASS, 'gap-2 ps-2', className)}
    >
      <p className="text-muted-foreground text-2xs font-medium tracking-wider uppercase">
        {t('newMessages')}
      </p>
      <span aria-hidden className="bg-border h-px min-w-4 flex-1" />
    </div>
  );
}

/** A line that marks a moment, not a status: a static muted icon, the text and the time. */
function MarkLine({
  Icon,
  text,
  at,
}: {
  Icon: LucideIcon;
  text: string;
  at: string;
}) {
  const format = useFormatter();
  return (
    <p
      data-slot="agent-status-event"
      className="text-muted-foreground flex h-5 min-w-0 items-center gap-1 text-xs leading-4"
    >
      <span className="inline-flex size-4 shrink-0 items-center justify-center">
        <StatusGlyph Icon={Icon} spinning={false} />
      </span>
      <span className="min-w-0 truncate">{text}</span>
      <span aria-hidden className="shrink-0">
        ·
      </span>
      <time dateTime={at} className="shrink-0 tabular-nums">
        {formatListTime(format, at)}
      </time>
    </p>
  );
}

/**
 * An agent's refused answer (uxrd.md MC-15, AC-04.1): "Answer not accepted: waiting for the report from “{name}”", built
 * from the field the `notice` entry carries. The agent keeps
 * working, so the line marks a moment rather than a status.
 */
export function AnswerRefusedLine({ data }: { data: AnswerRefusedPartData }) {
  const tAgents = useTranslations('agents');
  const text = tAgents('event.reportMissing', { name: data.missingReport });
  return <MarkLine Icon={FileTextIcon} text={text} at={data.createdAt} />;
}

/**
 * A training's result in its conversation (trainer-continue KD-5, AC-03.5): the trainer's line with the version and its
 * recommendation, or "nothing to improve" for a training that ended without a version, from the `notice` entry's
 * `trainingRound`; it stays in the feed after the next training.
 */
export function TrainingRoundLine({ data }: { data: TrainingRoundPartData }) {
  const t = useTranslations('chat.training');
  const recommendation = useRecommendationText();
  const text =
    data.result === null
      ? t('card.nothingToImprove')
      : t('roundResult', {
          version: data.result.version,
          recommendation: recommendation(data.result),
        });
  return <MarkLine Icon={FlaskConical} text={text} at={data.createdAt} />;
}

/**
 * The root waiting for a place under the running-agents limit (turn-context TC-05, MC-8): «Queued» and the note, in
 * place of the reply that has not started. A row without expansion and without data; the store announces the queue.
 */
export function QueuedLine() {
  const t = useTranslations('agents');
  return (
    <p
      data-slot="queued-line"
      className="text-muted-foreground flex min-h-5 min-w-0 items-start gap-1 text-xs leading-4"
    >
      <AgentStatus variant="label" status="queued" className="shrink-0" />
      <span aria-hidden className="shrink-0 py-0.5">
        ·
      </span>
      {/* A narrow feed wraps the note beside the label, never under it. */}
      <span className="min-w-0 py-0.5">{t('queuedNote')}</span>
    </p>
  );
}

type QuotaRead =
  | { status: 'loading' }
  | { status: 'ready'; row: MyModel | null; month: string };

/**
 * QS-01 (enterprise-access UXRD, KD-4): the quota failure with the model of the failed call (turn-context KD-8),
 * the spend and the quota of the month from the employee's row of that model, read when the line is shown (one
 * read for the lines of a feed shown together), and the hint under it.
 * Without the event's model or the row, or when the read fails, the line reads "Failed: quota used up". The line
 * announces itself politely where it stands (MC-17), once the text is known.
 */
function QuotaFailureLine({ data }: { data: EventPartData }) {
  const { createdAt, model } = data;
  const format = useFormatter();
  const t = useTranslations('errors');
  const [fetched, setFetched] = useState<QuotaRead>({ status: 'loading' });
  const read: QuotaRead =
    model === null ? { status: 'ready', row: null, month: '' } : fetched;

  useEffect(() => {
    if (model === null) return;
    let current = true;
    accessApi.modelsForFeed().then(
      (models) => {
        if (!current) return;
        const row = quotaRowOf(models, model, createdAt);
        if (row === null)
          logger.warn("feed: quota failure without the model's spent row", {
            model,
            at: createdAt,
          });
        setFetched({ status: 'ready', row, month: models.month });
      },
      (error: unknown) => {
        if (!current) return;
        logger.error('feed: access models read failed for a quota failure', {
          model,
          ...describeApiError(error),
        });
        setFetched({ status: 'ready', row: null, month: '' });
      },
    );
    return () => {
      current = false;
    };
  }, [model, createdAt]);

  const row = read.status === 'ready' ? read.row : null;
  const text =
    read.status === 'ready'
      ? quotaFailureText(t, format, row, read.month)
      : quotaFailureText(t, format, null, '');
  return (
    <div data-slot="quota-failure" className="flex min-w-0 flex-col">
      <AgentStatus variant="event" status="failed" text={text} at={createdAt} />
      <p className="text-muted-foreground pl-5 text-xs leading-4 font-medium">
        {t('quota.hint')}
      </p>
      <span aria-live="polite" className="sr-only">
        {read.status === 'ready' ? quotaFailureAnnouncement(t, row) : ''}
      </span>
    </div>
  );
}

type NamesRead =
  { status: 'loading' } | { status: 'ready'; names: ModelNames | undefined };

/**
 * A provider failure (model-providers UXRD MP-09, MC-9, MC-10): "Failed: {reason}" naming the model by its
 * title from the employee's models (the same read as the quota lines), the hint under it, and the polite
 * announcement once the text is known. Until the read settles, and when it fails, the model reads by its ID label;
 * an event without the failed call's model (turn-context KD-8) reads without the name.
 */
function ProviderFailureLine({
  data,
  reason,
}: {
  data: EventPartData;
  reason: ProviderFailureReason;
}) {
  const { createdAt, model } = data;
  const t = useTranslations('errors');
  const [read, setRead] = useState<NamesRead>({ status: 'loading' });

  useEffect(() => {
    let current = true;
    accessApi.modelsForFeed().then(
      (models) => {
        if (current)
          setRead({ status: 'ready', names: { models: models.models } });
      },
      (error: unknown) => {
        if (!current) return;
        logger.error('feed: access models read failed for a provider failure', {
          model,
          failure: reason,
          ...describeApiError(error),
        });
        setRead({ status: 'ready', names: undefined });
      },
    );
    return () => {
      current = false;
    };
  }, [model, reason]);

  const label =
    model === null
      ? undefined
      : formatModel(model, read.status === 'ready' ? read.names : undefined);
  const text = providerFailureText(t, reason, label);
  return (
    <div data-slot="provider-failure" className="flex min-w-0 flex-col">
      <AgentStatus
        variant="event"
        status="failed"
        text={t('failedEvent', { reason: text })}
        at={createdAt}
      />
      <p className="text-muted-foreground pl-5 text-xs leading-4 font-medium">
        {providerFailureHint(t, reason)}
      </p>
      <span aria-live="polite" className="sr-only">
        {read.status === 'ready'
          ? t('failedAnnouncement', { reason: text })
          : ''}
      </span>
    </div>
  );
}
