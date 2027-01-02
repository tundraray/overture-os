'use client';

import {
  CornerDownLeftIcon,
  LoaderCircleIcon,
  Trash2Icon,
  TriangleAlertIcon,
} from 'lucide-react';
import { useState } from 'react';
import { useFormatter, useTranslations } from 'use-intl';

import type { FeedState } from '@overture-os/client';
import type { DelayedMessage } from '@overture-os/contracts';

import {
  entryText,
  MessageTray,
  TooltipIconButton,
  useTrayDisclosure,
  VISIBLE_TRAY_ROWS,
} from '../../../elements';
import {
  cn,
  delayedActionErrorText,
  delayedReasonText,
  focusShellTarget,
  formatComingTime,
  useLogger,
} from '../../../lib';
import {
  useAnnounceRefusals,
  useComposerFocusTarget,
  useShellServices,
} from '../../../lib/shell';
import { useFeed } from '../feed/feed-context';

/** Marks a row's «Send now»: focus goes there after a delete. */
const SEND_NOW_ATTRIBUTE = 'data-delayed-send';

/** A row's own state while its action is on its way or after it failed (DD §State Transitions). */
type RowState = { busy: 'send' | 'delete' } | { error: string } | undefined;

type DelayedTrayProps = {
  delayed: readonly DelayedMessage[];
  /** The messages to a CLI its stop left unsent: they stand in the block without a term. */
  held: FeedState['held'];
  /** Below 768 px with a waiting stack the block folds into its heading line. */
  folded: boolean;
};

/**
 * The block «Scheduled» above the composer: the conversation's delayed messages by
 * term, each with «Send now» and «Delete». It follows the conversation's view and reads nothing itself; a refusal that
 * appears while the block is open is announced once.
 */
export function DelayedTray({ delayed, held, folded }: DelayedTrayProps) {
  const feed = useFeed();
  const t = useTranslations('chat');

  useAnnounceRefusals(delayed, (row, refusal) => ({
    key: 'announce.delayedRefused',
    values: { reason: delayedReasonText(t, refusal, row) },
  }));

  const tFormats = useTranslations('formats');
  const tQueue = useTranslations('agents.queue');
  const format = useFormatter();
  if (feed === null) return null;

  const textOf = ({ text, files }: Pick<DelayedMessage, 'text' | 'files'>) =>
    entryText(
      { text, files: files.length },
      tQueue('files', { count: files.length }),
    );

  const rows: Row[] = [
    ...delayed.map((row) => ({
      id: row.id,
      time: formatComingTime(format, tFormats, row.sendAt),
      text: textOf(row),
      reason:
        row.refusal === null ? null : delayedReasonText(t, row.refusal, row),
      // A new refusal comes with the re-read and is announced there.
      send: () => feed.sendDelayedNow(row.id),
      remove: () => feed.deleteDelayed(row.id),
    })),
    ...held.map((message) => ({
      id: message.messageId,
      time: null,
      text: textOf(message),
      reason: t('delayed.reasons.interrupted'),
      send: () => feed.sendHeld(message.messageId),
      remove: () => feed.deleteHeld(message.messageId),
    })),
  ];

  return <DelayedRows rows={rows} folded={folded} />;
}

/** A message of the block: one with a term, or one left without it. */
type Row = {
  id: string;
  time: string | null;
  text: string;
  /** Why it was not sent; null — it waits for its term. */
  reason: string | null;
  send: () => Promise<unknown>;
  remove: () => Promise<void>;
};

function DelayedRows({
  rows,
  folded,
}: {
  rows: readonly Row[];
  folded: boolean;
}) {
  const { announcer } = useShellServices();
  const field = useComposerFocusTarget();
  const logger = useLogger();
  const t = useTranslations('chat.delayed');
  const tChat = useTranslations('chat');
  const disclosure = useTrayDisclosure(folded);
  const [expanded, setExpanded] = useState(false);
  const [states, setStates] = useState<Record<string, RowState>>({});
  const [initialIds] = useState(() => new Set(rows.map((row) => row.id)));
  if (rows.length === 0) return null;

  const setRow = (id: string, state: RowState): void =>
    setStates((all) => ({ ...all, [id]: state }));

  const sendNow = async (row: Row) => {
    setRow(row.id, { busy: 'send' });

    try {
      await row.send();
      setRow(row.id, undefined);
    } catch (error) {
      // Logged by the store's command wrapper.
      const text = delayedActionErrorText(tChat, 'send', error);
      setRow(row.id, text === null ? undefined : { error: text });
    }
  };

  const remove = async (row: Row) => {
    const at = rows.indexOf(row);
    const after = rows[at + 1] ?? rows[at - 1];
    setRow(row.id, { busy: 'delete' });

    try {
      await row.remove();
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

    if (next === null) focusShellTarget(field, logger);
    else next.focus();
  };

  const rowName = ({ time, text, reason }: Row): string => {
    const name = time === null ? text : t('rowName', { time, text });
    return reason === null ? name : t('rowNameRefused', { name, reason });
  };

  const visible = expanded ? rows : rows.slice(0, VISIBLE_TRAY_ROWS);
  const hidden = rows.length - VISIBLE_TRAY_ROWS;

  return (
    <MessageTray
      {...disclosure}
      heading={t('heading', { count: rows.length })}
      aria-label={t('region')}
      data-slot="delayed-tray"
    >
      {() => (
        <>
          <ul className="flex flex-col">
            {visible.map((row) => {
              const state = states[row.id];
              const busy = state !== undefined && 'busy' in state;
              const { time, text, reason } = row;
              const indent = time === null ? 'pl-4.5' : 'min-[480px]:pl-30';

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
                    <span className="sr-only">{rowName(row)}</span>
                    <div className="flex min-w-0 items-center gap-2">
                      <div
                        aria-hidden
                        className={cn(
                          'flex min-w-0 flex-1',
                          time === null
                            ? 'items-center gap-1'
                            : 'flex-col min-[480px]:flex-row min-[480px]:items-baseline min-[480px]:gap-2',
                        )}
                      >
                        <span
                          className={cn(
                            'text-muted-foreground flex shrink-0 items-center gap-1 text-caption font-medium tabular-nums',
                            time !== null && 'w-28',
                          )}
                        >
                          {reason !== null && (
                            <TriangleAlertIcon className="text-destructive size-3.5 shrink-0" />
                          )}
                          {time}
                        </span>
                        <span className="text-foreground min-w-0 flex-1 truncate text-ui">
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
                        className={cn('text-destructive text-caption', indent)}
                      >
                        {t('notSent', { reason })}
                      </p>
                    )}
                    {state !== undefined && 'error' in state && (
                      <p
                        role="alert"
                        className={cn('text-destructive text-caption', indent)}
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
              className="text-muted-foreground self-start rounded-sm text-caption font-medium tabular-nums hover:underline touch:h-10"
            >
              {expanded ? t('collapse') : t('more', { count: hidden })}
            </button>
          )}
        </>
      )}
    </MessageTray>
  );
}
