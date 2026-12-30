'use client';

import { ArrowDownIcon, InfoIcon } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useLocale, useTranslations } from 'use-intl';

import type { Tray, TrayEntry } from '@overture-os/client';
import { LanguageSchema } from '@overture-os/contracts';

import { agentDescription } from '../../../builtin-name';
import { useShellServices } from '../../../lib/shell/shell-services';
import {
  entryText,
  MessageTray,
  useTrayDisclosure,
  VISIBLE_TRAY_ROWS,
} from '../../../message-tray';
import { cn } from '../../../utils';
import { AssistantSource } from '../thread/source-caption';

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
  const locale = LanguageSchema.parse(useLocale());
  const disclosure = useTrayDisclosure(folded);
  useAnnounceNewEntries(entries);
  // Entries present at first render (a reload, a re-read) do not animate; only later ones open.
  const [initialIds] = useState(
    () => new Set(entries.map((entry) => entry.id)),
  );

  if (entries.length === 0) return null;

  const visible = entries.slice(0, VISIBLE_TRAY_ROWS);
  const hidden = entries.length - visible.length;

  return (
    <MessageTray
      {...disclosure}
      heading={t('heading', { count: entries.length })}
      aria-label={t('region')}
      data-slot="queue-tray"
      data-state={blocked ? 'blocked' : 'queued'}
    >
      {() => (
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
                <div
                  className={cn(
                    'flex min-h-0 min-w-0 items-baseline gap-2 overflow-hidden py-0.5',
                    entry.fromAssistant && 'flex-col gap-0',
                  )}
                >
                  <span
                    className={cn(
                      'text-muted-foreground shrink-0 text-caption font-medium',
                      !entry.fromAssistant && 'w-20',
                    )}
                  >
                    {entry.fromAssistant ? (
                      <AssistantSource />
                    ) : (
                      t(`source.${entry.source}`)
                    )}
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
    </MessageTray>
  );
}
