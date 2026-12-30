'use client';

import { useState, type FC, type ReactNode } from 'react';
import { TriangleAlertIcon } from 'lucide-react';
import { useFormatter, useTranslations } from 'use-intl';
import type { CliView, ConversationView } from '@overture-os/contracts';
import { cliNameOf, formatModel } from '@overture-os/client';
import { Button } from './button';
import { cn } from './utils';
import { HoverCard } from './popover';
import { Skeleton } from './skeleton';
import type { Formatter } from './formats';

/** From this share of the compaction threshold the ring and the bar turn to warning (conversation-meter.md). */
const SOON_SHARE = 0.8;

/** The button: ghost, 32 px (40 px under a finger), radius md, 8 px sides, 6 px between ring and cost (part 1). */
const BUTTON =
  'h-8 gap-1.5 rounded-md px-2 text-caption font-normal tabular-nums text-muted-foreground hover:bg-state-hover hover:text-foreground data-popup-open:bg-state-hover touch:h-10';

type Chat = ConversationView['chat'];

/** The history's fill: none yet, compacted with no call since, or a share of the threshold (chat-elements KD-3). */
type Fill =
  | { kind: 'empty' }
  | { kind: 'compacted' }
  | { kind: 'share'; tokens: number; threshold: number; share: number };

function fillOf(chat: Chat): Fill {
  if (chat.contextTokens === null || chat.compactionThreshold === null)
    return chat.costUsd === 0 ? { kind: 'empty' } : { kind: 'compacted' };
  return {
    kind: 'share',
    tokens: chat.contextTokens,
    threshold: chat.compactionThreshold,
    share: chat.contextTokens / chat.compactionThreshold,
  };
}

/** The conversation's cost: «Money», and «< 0,01 $» under a cent (part 3). */
function costText(format: Formatter, usd: number): string {
  return usd > 0 && usd < 0.01
    ? `< ${format.number(0.01, 'usd')}`
    : format.number(usd, 'usd');
}

/** What the button and the Overview's line show: the fill, whether compaction is near, its whole percent and the cost. */
function meterOf(format: Formatter, chat: Chat) {
  const fill = fillOf(chat);
  const soon = fill.kind === 'share' && fill.share >= SOON_SHARE;
  return {
    fill,
    soon,
    percent: fill.kind === 'share' ? Math.round(fill.share * 100) : 0,
    cost: costText(format, chat.costUsd),
    tone: soon ? 'text-warning' : 'text-muted-foreground',
  };
}

/** The button and its card: hover and focus show the card, a press pins it. */
const MeterCard: FC<{ label: string; face: ReactNode; card: ReactNode }> = ({
  label,
  face,
  card,
}) => {
  const [open, setOpen] = useState(false);
  const [pinned, setPinned] = useState(false);

  const close = () => {
    setPinned(false);
    setOpen(false);
  };

  return (
    <HoverCard
      open={open}
      onOpenChange={(next, reason) => {
        // A press pins and unpins in `onClick`; a pinned card stays until Esc, a press outside or the button again.
        if (reason === 'trigger-press') return;
        if (next) setOpen(true);
        else if (
          !pinned ||
          (reason !== 'trigger-hover' && reason !== 'trigger-blur')
        )
          close();
      }}
      trigger={
        <Button
          type="button"
          variant="ghost"
          className={BUTTON}
          aria-label={label}
          aria-expanded={pinned}
        />
      }
      onClick={() => {
        if (pinned) close();
        else {
          setPinned(true);
          setOpen(true);
        }
      }}
      align="end"
      className="w-[280px] gap-2 p-3"
      card={card}
    >
      {face}
    </HoverCard>
  );
};

export const ChatMeter: FC<{ chat: Chat }> = ({ chat }) => {
  const t = useTranslations('chat.meter');
  const format = useFormatter();
  const { fill, soon, percent, cost, tone } = meterOf(format, chat);
  return (
    <MeterCard
      label={
        fill.kind === 'share'
          ? t('label', { percent, cost })
          : t(fill.kind === 'empty' ? 'labelEmpty' : 'labelCompacted', { cost })
      }
      face={
        <>
          <Ring share={fill.kind === 'share' ? fill.share : 0} tone={tone} />
          <span aria-hidden className="@max-[30rem]:hidden">
            {cost}
          </span>
        </>
      }
      card={
        <>
          <p className="text-muted-foreground text-caption font-medium">
            {t('title')}
          </p>
          {fill.kind === 'share' ? (
            <>
              <Row
                label={t('history')}
                value={t('historyValue', {
                  tokens: fill.tokens,
                  threshold: fill.threshold,
                })}
              />
              <div className="flex items-center gap-2">
                <div className="bg-border h-1 flex-1 overflow-hidden rounded-sm">
                  <div
                    className={cn(
                      'h-full',
                      soon ? 'bg-warning' : 'bg-muted-foreground',
                    )}
                    style={{ width: `${Math.min(fill.share, 1) * 100}%` }}
                  />
                </div>
                <span className="text-muted-foreground text-caption tabular-nums">
                  {format.number(fill.share, {
                    style: 'percent',
                    maximumFractionDigits: 0,
                  })}
                </span>
              </div>
              {soon && (
                <p className="flex items-center gap-1.5 text-caption text-foreground">
                  <TriangleAlertIcon
                    aria-hidden
                    className="text-warning size-3.5 shrink-0"
                  />
                  {t('soon')}
                </p>
              )}
            </>
          ) : (
            <p className="text-foreground">
              {t(fill.kind === 'empty' ? 'empty' : 'compacted')}
            </p>
          )}
          {chat.compactionThreshold !== null && (
            <p className="text-muted-foreground line-clamp-2 text-caption">
              {t('thresholdHint', { threshold: chat.compactionThreshold })}
            </p>
          )}
          <div className="border-t" />
          <Row label={t('cost')} value={cost} />
          <p className="text-muted-foreground line-clamp-2 text-caption">
            {t('costScope')}
          </p>
        </>
      }
    />
  );
};

/** What the CLI says the conversation cost: a sum with its source, or that it is unknown. */
function useCliCost({ executor, costUsd }: CliView): string {
  const t = useTranslations('chat.cli.cost');
  const format = useFormatter();
  return costUsd === null
    ? t('unknown')
    : t('reported', {
        amount: costText(format, costUsd),
        cli: cliNameOf(executor),
      });
}

/** The cost of a conversation with a CLI, which manages its context itself: no ring and no history. */
export const CliMeter: FC<{ cli: CliView }> = ({ cli }) => {
  const t = useTranslations('chat.cli.cost');
  const format = useFormatter();
  const cost = useCliCost(cli);
  return (
    <MeterCard
      label={cost}
      face={
        <>
          <span aria-hidden className="@max-[30rem]:hidden">
            {cost}
          </span>
          <span aria-hidden className="hidden @max-[30rem]:inline">
            {cli.costUsd === null ? '—' : costText(format, cli.costUsd)}
          </span>
        </>
      }
      card={
        <>
          <p className="text-foreground">{cost}</p>
          <p className="text-muted-foreground text-caption">
            {t('payer', { cli: cliNameOf(cli.executor) })}
          </p>
        </>
      }
    />
  );
};

/**
 * The variant «Строка в «Обзоре»» (conversation-meter.md): the model, the ring with the context's fill and the cost in
 * one Caption line, not a button and without the card; from 80 % the note on near compaction under it. A screen reader
 * hears one phrase. `chat` is null while the conversation is unread: the line's skeleton.
 */
export const ConversationMeterLine: FC<{ chat: Chat | null }> = ({ chat }) => {
  if (chat === null) return <Skeleton className="mx-3 h-5 w-50" />;
  return chat.cli === null ? (
    <ModelMeterLine chat={chat} />
  ) : (
    <CliMeterLine cli={chat.cli} />
  );
};

const CliMeterLine: FC<{ cli: CliView }> = ({ cli }) => (
  <p className="text-muted-foreground px-3 text-caption tabular-nums">
    {useCliCost(cli)}
  </p>
);

const ModelMeterLine: FC<{ chat: Chat }> = ({ chat }) => {
  const t = useTranslations('chat.meter');
  const format = useFormatter();
  const { fill, soon, percent, cost, tone } = meterOf(format, chat);
  const model = formatModel(chat.model);
  const context =
    fill.kind === 'share'
      ? t('lineContext', { percent })
      : t(fill.kind === 'empty' ? 'lineEmpty' : 'lineCompacted');
  const label =
    fill.kind === 'share'
      ? t('lineLabel', { model, percent, cost })
      : t(fill.kind === 'empty' ? 'lineLabelEmpty' : 'lineLabelCompacted', {
          model,
          cost,
        });
  return (
    <div className="text-muted-foreground flex flex-col gap-1 px-3 text-caption">
      <p className="sr-only">{label}</p>
      <p
        aria-hidden
        className="flex h-5 min-w-0 items-center gap-1.5 tabular-nums"
      >
        <span className="min-w-0 truncate">{model}</span>
        <span>·</span>
        <Ring share={fill.kind === 'share' ? fill.share : 0} tone={tone} />
        <span className={cn('shrink-0', soon && 'text-warning')}>
          {context}
        </span>
        <span>·</span>
        <span className="shrink-0">{cost}</span>
      </p>
      {soon && (
        <p className="text-foreground flex items-center gap-1.5">
          <TriangleAlertIcon
            aria-hidden
            className="text-warning size-3.5 shrink-0"
          />
          {t('soon')}
        </p>
      )}
    </div>
  );
};

/** A line of the card: UI label on the left, the value in tabular figures on the right (part 5). */
const Row: FC<{ label: string; value: string }> = ({ label, value }) => (
  <p className="flex items-baseline justify-between gap-3 text-foreground">
    <span>{label}</span>
    <span className="tabular-nums">{value}</span>
  </p>
);

/** The ring: 16 px, 2 px line, the `--border` track and an arc clockwise from the top as long as the share (part 2). */
const Ring: FC<{ share: number; tone: string }> = ({ share, tone }) => (
  <svg
    aria-hidden
    viewBox="0 0 16 16"
    className={cn('size-4 shrink-0 -rotate-90', tone)}
  >
    <circle
      cx="8"
      cy="8"
      r="7"
      fill="none"
      strokeWidth="2"
      className="stroke-border"
    />
    {share > 0 && (
      <circle
        cx="8"
        cy="8"
        r="7"
        fill="none"
        strokeWidth="2"
        stroke="currentColor"
        pathLength={100}
        strokeDasharray={`${Math.min(share, 1) * 100} 100`}
      />
    )}
  </svg>
);
