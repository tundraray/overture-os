'use client';

import { useEffect, useRef, useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import {
  ArrowDownIcon,
  ChevronDownIcon,
  ClockIcon,
  InfoIcon,
} from 'lucide-react';
import { useShellServices } from '@/lib/shell/shell-services';
import type { Tray, TrayEntry } from '@/features/chat/feed/to-feed';
import { agentDescription } from '@/i18n/builtin-name';
import { prefersReducedMotion } from '@/lib/motion';
import { cn } from '@/lib/utils';

/** message-queue.md, Variants: three entries are shown, the rest fold into "and {N} more". */
const VISIBLE_ENTRIES = 3;

/**
 * A working agent of the strip "Conversation agents": scrolls the feed to its run row (`data-agent-id`) and moves focus
 * onto it (message-queue.md, the strip's States).
 */
export function focusFeedCard(agentId: string): void {
  const card = document.querySelector<HTMLElement>(
    `[data-agent-id="${CSS.escape(agentId)}"]`,
  );
  if (card === null) return;
  card.scrollIntoView({
    block: 'center',
    behavior: prefersReducedMotion() ? 'auto' : 'smooth',
  });
  card.focus({ preventScroll: true });
}

/**
 * message-queue.md, Content Rules: a message with files ends with their count after « · », a message without text is
 * the count only (conversation-files MC-6).
 */
export const entryText = (
  { text, files }: Pick<TrayEntry, 'text' | 'files'>,
  count: string,
): string => (files === 0 ? text : text === '' ? count : `${text} · ${count}`);

const countUser = (entries: readonly TrayEntry[]): number =>
  entries.filter((e) => e.source === 'user').length;

/**
 * Speaks MC-21 once per new message of the user, through the shell's only polite region. The count
 * (not the ids) decides: an optimistic entry swapped for its queued copy keeps the count and stays silent,
 * entries present at mount (a reload) and deliveries are not announced.
 */
function useAnnounceNewEntries(entries: readonly TrayEntry[]): void {
  const { announcer } = useShellServices();
  const userCount = countUser(entries);
  const previous = useRef(userCount);
  useEffect(() => {
    if (userCount > previous.current)
      announcer.getState().announce('announce.messageQueued');
    previous.current = userCount;
  }, [announcer, userCount]);
}

export type QueueTrayProps = {
  /** `trayEntries` of the feed: the entries and whether a decision blocks them. */
  tray: Tray;
  /** "To the request": opens the earliest card of the waiting stack; null while the stack is empty. */
  onToRequest: (() => void) | null;
  /** Below 768 px with a waiting stack the tray folds into its heading line (message-queue.md, «Свёрнут»). */
  folded: boolean;
};

/**
 * The queue tray above the composer (message-queue.md, UXRD CV-04, MC-21): what was accepted and the
 * agent or the chat has not received yet. An empty tray renders nothing and takes no space.
 */
export function QueueTray({ tray, onToRequest, folded }: QueueTrayProps) {
  const { entries, blocked } = tray;
  const t = useTranslations('agents.queue');
  const locale = useLocale();
  const [unfolded, setUnfolded] = useState(false);
  useAnnounceNewEntries(entries);
  // Entries present at first render (a reload, a re-read) do not animate; only later ones open.
  const [initialIds] = useState(
    () => new Set(entries.map((entry) => entry.id)),
  );

  if (entries.length === 0) return null;

  const visible = entries.slice(0, VISIBLE_ENTRIES);
  const hidden = entries.length - visible.length;
  const heading = t('heading', { count: entries.length });
  const shut = folded && !unfolded;

  return (
    <section
      aria-label={t('region')}
      data-slot="queue-tray"
      data-state={blocked ? 'blocked' : 'queued'}
      className="bg-muted flex w-full min-w-0 shrink-0 flex-col gap-1 rounded-lg border px-3 py-2"
    >
      {folded ? (
        <button
          type="button"
          aria-expanded={!shut}
          onClick={() => setUnfolded((value) => !value)}
          className="text-muted-foreground flex h-4 items-center gap-1.5 rounded-sm text-caption font-medium tabular-nums touch:h-10"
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
        <p className="text-muted-foreground flex h-4 items-center gap-1.5 text-caption font-medium tabular-nums">
          <ClockIcon aria-hidden className="size-3.5 shrink-0" />
          {heading}
        </p>
      )}
      {!shut && (
        <>
          <ul className="flex flex-col">
            {visible.map((entry) => (
              <li
                key={entry.id}
                className={cn(
                  'grid grid-rows-[1fr]',
                  !initialIds.has(entry.id) &&
                    'transition-[grid-template-rows] duration-(--duration-fast) starting:grid-rows-[0fr]',
                )}
              >
                <div className="flex min-h-0 min-w-0 items-baseline gap-2 overflow-hidden py-0.5">
                  <span className="text-muted-foreground w-20 shrink-0 text-caption font-medium">
                    {t(`source.${entry.source}`)}
                  </span>
                  <span className="text-foreground line-clamp-2 min-w-0 flex-1 text-ui break-words">
                    {entry.source === 'report'
                      ? agentDescription(
                          { description: entry.text, origin: null },
                          locale,
                        )
                      : entryText(entry, t('files', { count: entry.files }))}
                  </span>
                </div>
              </li>
            ))}
          </ul>
          {hidden > 0 && (
            <p className="text-muted-foreground pl-22 text-caption font-medium tabular-nums">
              {t('more', { count: hidden })}
            </p>
          )}
          {blocked && (
            <p className="text-foreground flex items-start gap-1.5 text-ui">
              <InfoIcon
                aria-hidden
                className="text-info mt-0.5 size-4 shrink-0"
              />
              <span className="min-w-0">
                {t('blocked')}
                {onToRequest !== null && (
                  <>
                    {' '}
                    <button
                      type="button"
                      onClick={onToRequest}
                      className="text-primary inline-flex items-center gap-0.5 rounded-sm align-baseline hover:underline touch:h-10"
                    >
                      {t('toDecision')}
                      <ArrowDownIcon aria-hidden className="size-3.5" />
                    </button>
                  </>
                )}
              </span>
            </p>
          )}
        </>
      )}
    </section>
  );
}
