'use client';

import { useEffect, useRef, useState } from 'react';
import { useFormatter, useTranslations } from 'next-intl';
import {
  ChevronDownIcon,
  ClockIcon,
  CornerDownLeftIcon,
  LoaderCircleIcon,
  Trash2Icon,
  TriangleAlertIcon,
} from 'lucide-react';
import type { DelayedMessage } from '@overture-os/contracts';
import { TooltipIconButton } from '@/components/tooltip-icon-button';
import { formatComingTime } from '@/i18n/formats';
import { focusShellTarget } from '@/lib/focus';
import { useComposerFocusTarget } from '@/lib/shell/beside-tab';
import { cn } from '@/lib/utils';
import { entryText } from '@/features/chat/cards/queue-tray';
import {
  delayedActionErrorText,
  delayedReasonText,
} from '@/features/chat/delayed-errors';
import { useFeed } from '@/features/chat/feed/feed-context';
import { useShellServices } from '@/lib/shell/shell-services';

/** message-queue.md, «Отложено»: three rows are shown, the rest open under «{N} more». */
const VISIBLE_ROWS = 3;

/** Marks a row's «Send now»: focus goes there after a delete (message-queue.md, Accessibility «Отложено»). */
const SEND_NOW_ATTRIBUTE = 'data-delayed-send';

/** A row's own state while its action is on its way or after it failed (DD §State Transitions). */
type RowState = { busy: 'send' | 'delete' } | { error: string } | undefined;

/**
 * The block «Scheduled» above the composer (composer-context LT-02, LT-03, KD-5; message-queue.md, variant «Отложено»):
 * the conversation's delayed messages by term, each with «Send now» and «Delete». It follows the conversation's view and
 * reads nothing itself; a refusal that appears while the block is open is announced once (MC-9).
 */
export function DelayedTray({
  delayed,
  folded,
}: {
  delayed: readonly DelayedMessage[];
  /** Below 768 px with a waiting stack the block folds into its heading line (message-queue.md, «Свёрнут»). */
  folded: boolean;
}) {
  const t = useTranslations('chat.delayed');
  const tChat = useTranslations('chat');
  const tQueue = useTranslations('agents.queue');
  const tFormats = useTranslations('formats');
  const format = useFormatter();
  const feed = useFeed();
  const { announcer } = useShellServices();
  const field = useComposerFocusTarget();
  const [unfolded, setUnfolded] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [states, setStates] = useState<Record<string, RowState>>({});
  const [initialIds] = useState(() => new Set(delayed.map((row) => row.id)));
  useAnnounceRefusals(delayed);

  if (delayed.length === 0 || feed === null) return null;

  const setRow = (id: string, state: RowState): void =>
    setStates((all) => ({ ...all, [id]: state }));

  const sendNow = async (row: DelayedMessage) => {
    setRow(row.id, { busy: 'send' });
    try {
      // A new refusal comes with the re-read and is announced there.
      await feed.sendDelayedNow(row.id);
      setRow(row.id, undefined);
    } catch (error) {
      // Logged by the store's command wrapper.
      const text = delayedActionErrorText(tChat, 'send', error);
      setRow(row.id, text === null ? undefined : { error: text });
    }
  };

  const remove = async (row: DelayedMessage) => {
    const at = delayed.indexOf(row);
    const after = delayed[at + 1] ?? delayed[at - 1];
    setRow(row.id, { busy: 'delete' });
    try {
      await feed.deleteDelayed(row.id);
    } catch (error) {
      const text = delayedActionErrorText(tChat, 'delete', error);
      setRow(row.id, text === null ? undefined : { error: text });
      return;
    }
    setRow(row.id, undefined);
    announcer.getState().announce('announce.delayedDeleted');
    const next =
      after === undefined
        ? null
        : document.querySelector<HTMLElement>(
            `[${SEND_NOW_ATTRIBUTE}="${CSS.escape(after.id)}"]`,
          );
    if (next === null) focusShellTarget(field);
    else next.focus();
  };

  const visible = expanded ? delayed : delayed.slice(0, VISIBLE_ROWS);
  const hidden = delayed.length - VISIBLE_ROWS;
  const heading = t('heading', { count: delayed.length });
  const shut = folded && !unfolded;

  return (
    <section
      aria-label={t('region')}
      data-slot="delayed-tray"
      className="bg-muted flex w-full min-w-0 shrink-0 flex-col gap-1 rounded-lg border px-3 py-2"
    >
      {folded ? (
        <button
          type="button"
          aria-expanded={!shut}
          onClick={() => setUnfolded((value) => !value)}
          className="text-muted-foreground flex h-4 items-center gap-1.5 rounded-sm text-xs leading-4 font-medium tabular-nums touch:h-10"
        >
          <ClockIcon aria-hidden className="size-3.5 shrink-0" />
          <span className="min-w-0 flex-1 text-start">{heading}</span>
          <ChevronDownIcon
            aria-hidden
            className={cn(
              'size-3 shrink-0 transition-transform duration-(--duration-fast)',
              !shut && 'rotate-180',
            )}
          />
        </button>
      ) : (
        <p className="text-muted-foreground flex h-4 items-center gap-1.5 text-xs leading-4 font-medium tabular-nums">
          <ClockIcon aria-hidden className="size-3.5 shrink-0" />
          {heading}
        </p>
      )}
      {!shut && (
        <>
          <ul className="flex flex-col">
            {visible.map((row) => {
              const state = states[row.id];
              const busy = state !== undefined && 'busy' in state;
              const time = formatComingTime(format, tFormats, row.sendAt);
              const text = entryText(
                { text: row.text, files: row.files.length },
                tQueue('files', { count: row.files.length }),
              );
              const reason =
                row.refusal === null
                  ? null
                  : delayedReasonText(tChat, row.refusal, row.record);
              return (
                <li
                  key={row.id}
                  className={cn(
                    'grid grid-rows-[1fr]',
                    !initialIds.has(row.id) &&
                      'transition-[grid-template-rows] duration-(--duration-fast) starting:grid-rows-[0fr]',
                  )}
                >
                  <div className="flex min-h-0 min-w-0 flex-col overflow-hidden py-0.5">
                    <span className="sr-only">
                      {reason === null
                        ? t('rowName', { time, text })
                        : t('rowNameRefused', { time, text, reason })}
                    </span>
                    <div className="flex min-w-0 items-center gap-2">
                      <div
                        aria-hidden
                        className="flex min-w-0 flex-1 flex-col min-[480px]:flex-row min-[480px]:items-baseline min-[480px]:gap-2"
                      >
                        <span className="text-muted-foreground flex w-24 shrink-0 items-center gap-1 text-xs leading-4 font-medium tabular-nums">
                          {reason !== null && (
                            <TriangleAlertIcon className="text-destructive size-3.5 shrink-0" />
                          )}
                          {time}
                        </span>
                        <span className="text-foreground min-w-0 flex-1 truncate text-sm leading-5">
                          {text}
                        </span>
                      </div>
                      <TooltipIconButton
                        tooltip={t('sendNow')}
                        side="top"
                        type="button"
                        className="touch:size-10"
                        disabled={busy}
                        onClick={() => void sendNow(row)}
                        data-delayed-send={row.id}
                      >
                        {state !== undefined &&
                        'busy' in state &&
                        state.busy === 'send' ? (
                          <LoaderCircleIcon
                            aria-hidden
                            className="size-3.5 animate-spin"
                          />
                        ) : (
                          <CornerDownLeftIcon
                            aria-hidden
                            className="size-3.5"
                          />
                        )}
                      </TooltipIconButton>
                      <TooltipIconButton
                        tooltip={t('delete')}
                        side="top"
                        type="button"
                        className="touch:size-10"
                        disabled={busy}
                        onClick={() => void remove(row)}
                      >
                        {state !== undefined &&
                        'busy' in state &&
                        state.busy === 'delete' ? (
                          <LoaderCircleIcon
                            aria-hidden
                            className="size-3.5 animate-spin"
                          />
                        ) : (
                          <Trash2Icon aria-hidden className="size-3.5" />
                        )}
                      </TooltipIconButton>
                    </div>
                    {reason !== null && (
                      <p
                        aria-hidden
                        className="text-destructive text-xs leading-4 min-[480px]:pl-26"
                      >
                        {t('notSent', { reason })}
                      </p>
                    )}
                    {state !== undefined && 'error' in state && (
                      <p
                        role="alert"
                        className="text-destructive text-xs leading-4 min-[480px]:pl-26"
                      >
                        {state.error}
                      </p>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
          {hidden > 0 && (
            <button
              type="button"
              onClick={() => setExpanded((value) => !value)}
              className="text-muted-foreground self-start rounded-sm text-xs leading-4 font-medium tabular-nums hover:underline touch:h-10"
            >
              {expanded ? t('collapse') : t('more', { count: hidden })}
            </button>
          )}
        </>
      )}
    </section>
  );
}

/**
 * MC-9: a refusal that appears on a row while the block is open is announced once, politely; rows already refused when
 * the block appeared are not.
 */
function useAnnounceRefusals(delayed: readonly DelayedMessage[]): void {
  const t = useTranslations('chat');
  const { announcer } = useShellServices();
  const known = useRef(
    new Map(delayed.map((row) => [row.id, row.refusal] as const)),
  );
  useEffect(() => {
    for (const row of delayed) {
      const before = known.current.get(row.id);
      if (row.refusal !== null && row.refusal !== before)
        announcer.getState().announce('announce.delayedRefused', {
          reason: delayedReasonText(t, row.refusal, row.record),
        });
    }
    known.current = new Map(delayed.map((row) => [row.id, row.refusal]));
  }, [announcer, delayed, t]);
}
