'use client';

import {
  CornerDownLeftIcon,
  LoaderCircleIcon,
  Trash2Icon,
  TriangleAlertIcon,
} from 'lucide-react';
import { useState } from 'react';
import { useFormatter, useTranslations } from 'use-intl';

import type { FeedStore } from '@overture-os/client';
import type { DelayedMessage } from '@overture-os/contracts';

import { useLogger } from '../../../app-platform';
import {
  delayedActionErrorText,
  delayedReasonText,
} from '../../../delayed-errors';
import { focusShellTarget } from '../../../focus';
import { formatComingTime } from '../../../formats';
import { useComposerFocusTarget } from '../../../lib/shell/beside-tab';
import { useShellServices } from '../../../lib/shell/shell-services';
import { useAnnounceRefusals } from '../../../lib/shell/use-announce-refusals';
import {
  entryText,
  MessageTray,
  useTrayDisclosure,
  VISIBLE_TRAY_ROWS,
} from '../../../message-tray';
import { TooltipIconButton } from '../../../tooltip-icon-button';
import { cn } from '../../../utils';
import { useFeed } from '../feed/feed-context';

/** Marks a row's «Send now»: focus goes there after a delete (message-queue.md, Accessibility «Отложено»). */
const SEND_NOW_ATTRIBUTE = 'data-delayed-send';

/** A row's own state while its action is on its way or after it failed (DD §State Transitions). */
type RowState = { busy: 'send' | 'delete' } | { error: string } | undefined;

type DelayedTrayProps = {
  delayed: readonly DelayedMessage[];
  /** Below 768 px with a waiting stack the block folds into its heading line (message-queue.md, «Свёрнут»). */
  folded: boolean;
};

/**
 * The block «Scheduled» above the composer (message-queue.md, the scheduled variant): the conversation's delayed messages by
 * term, each with «Send now» and «Delete». It follows the conversation's view and reads nothing itself; a refusal that
 * appears while the block is open is announced once.
 */
export function DelayedTray({ delayed, folded }: DelayedTrayProps) {
  const feed = useFeed();
  const t = useTranslations('chat');

  useAnnounceRefusals(delayed, (row, refusal) => ({
    key: 'announce.delayedRefused',
    values: { reason: delayedReasonText(t, refusal, row) },
  }));

  return feed && <DelayedRows feed={feed} delayed={delayed} folded={folded} />;
}

function DelayedRows({
  feed,
  delayed,
  folded,
}: DelayedTrayProps & { feed: FeedStore }) {
  const { announcer } = useShellServices();
  const field = useComposerFocusTarget();
  const logger = useLogger();
  const t = useTranslations('chat.delayed');
  const tChat = useTranslations('chat');
  const tQueue = useTranslations('agents.queue');
  const tFormats = useTranslations('formats');
  const format = useFormatter();
  const disclosure = useTrayDisclosure(folded);
  const [expanded, setExpanded] = useState(false);
  const [states, setStates] = useState<Record<string, RowState>>({});
  const [initialIds] = useState(() => new Set(delayed.map((row) => row.id)));
  if (delayed.length === 0) return null;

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

    if (next === null) focusShellTarget(field, logger);
    else next.focus();
  };

  const visible = expanded ? delayed : delayed.slice(0, VISIBLE_TRAY_ROWS);
  const hidden = delayed.length - VISIBLE_TRAY_ROWS;

  return (
    <MessageTray
      {...disclosure}
      heading={t('heading', { count: delayed.length })}
      aria-label={t('region')}
      data-slot="delayed-tray"
    >
      {() => (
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
                  : delayedReasonText(tChat, row.refusal, row);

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
                        <span className="text-muted-foreground flex w-28 shrink-0 items-center gap-1 text-caption font-medium tabular-nums">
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
                        className="text-destructive text-caption min-[480px]:pl-30"
                      >
                        {t('notSent', { reason })}
                      </p>
                    )}
                    {state !== undefined && 'error' in state && (
                      <p
                        role="alert"
                        className="text-destructive text-caption min-[480px]:pl-30"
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
