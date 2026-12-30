'use client';
import { cn } from '../../../utils';
import { Segments } from '../../../segments';
import { Skeleton } from '../../../skeleton';
import { formatListTime } from '../../../formats';
import { useResource } from '../../../use-resource';
import { isMobileViewport } from '../../../sidebar';
import { useReloadOnThreadChange } from '../../../session-task-list';
import { useShellServices } from '../../../lib/shell/shell-services';
import { plainLine } from '../../../plain-line';
import { SKELETON_DELAY_MS, TabError } from '../../../panel-read';
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
} from 'react';
import { PaperclipIcon } from 'lucide-react';
import { useFormatter, useTranslations } from 'use-intl';
import type { OutlineRow, ThreadOutlineResponse } from '@overture-os/contracts';

const EMPTY_OUTLINE: ThreadOutlineResponse = { rows: [] };

const FILTERS = ['all', 'mine', 'agent'] as const;
type Filter = (typeof FILTERS)[number];

const AUTHOR_OF: Record<Exclude<Filter, 'all'>, OutlineRow['author']> = {
  mine: 'user',
  agent: 'agent',
};

/** Rows of the loading state. */
const SKELETON_ROWS = 8;

/** A row's text; null — an agent's answer without text, shown as «Answer without text». */
function rowText(row: OutlineRow): string | null {
  const text = plainLine(row.text);
  if (text !== '') return text;
  return row.author === 'user' ? row.files.join(', ') : null;
}

/**
 * The view «Outline» of the conversation: the filter «All, Mine, Agent's» and a row per user message and main-agent
 * answer. Choosing a row has the feed show its message; focus stays on the row, below 768 px the panel closes and the
 * message takes focus.
 */
export function OutlineTab({ threadId }: { threadId: string | null }) {
  const { apiClient, feedTargets, panel } = useShellServices();
  const outline = useResource(
    () =>
      threadId === null
        ? Promise.resolve(EMPTY_OUTLINE)
        : apiClient.getThreadOutline(threadId),
    threadId ?? '',
    'outline',
  );
  useReloadOnThreadChange(threadId, outline.reload);
  const t = useTranslations('shell.panel.outline');
  const [filter, setFilter] = useState<Filter>('all');
  const read = outline.data;

  const showMessage = (seq: number): void => {
    if (threadId === null) return;
    if (isMobileViewport() && panel.getState().open) panel.toggle();
    feedTargets.open({
      kind: 'place',
      source: { kind: 'thread', threadId },
      seq,
      callId: null,
      opener: { kind: 'outline' },
    });
  };

  let body;
  if (outline.status === 'loading' && read === undefined)
    body = <OutlineLoading />;
  else if (read === undefined)
    body = <TabError text={t('loadError')} onRetry={outline.reload} />;
  else {
    const rows =
      filter === 'all'
        ? read.rows
        : read.rows.filter((row) => row.author === AUTHOR_OF[filter]);
    body =
      rows.length === 0 ? (
        <p className="text-muted-foreground flex flex-1 items-center justify-center p-6 text-center text-body">
          {t(`empty.${filter}`)}
        </p>
      ) : (
        <OutlineList showMessage={showMessage} rows={rows} filter={filter} />
      );
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2">
      <Segments
        aria-label={t('filter')}
        items={FILTERS.map((item) => ({
          value: item,
          label: t(`filters.${item}`),
        }))}
        value={filter}
        onChange={setFilter}
        className="flex shrink-0 gap-1"
        segmentClassName="touch:h-9"
      />
      {body}
    </div>
  );
}

/** Eight row skeletons after 150 ms; a screen reader hears «Loading outline…» at once. */
function OutlineLoading() {
  const t = useTranslations('shell.panel.outline');
  const [late, setLate] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setLate(true), SKELETON_DELAY_MS);
    return () => clearTimeout(timer);
  }, []);
  return (
    <div role="status" aria-busy className="flex flex-col">
      <span className="sr-only">{t('loading')}</span>
      {late &&
        Array.from({ length: SKELETON_ROWS }, (_, at) => (
          <Skeleton aria-hidden key={at} className="my-1 h-5" />
        ))}
    </div>
  );
}

const ROW_KEYS: Readonly<Record<string, (at: number, last: number) => number>> =
  {
    ArrowUp: (at) => Math.max(0, at - 1),
    ArrowDown: (at, last) => Math.min(last, at + 1),
    Home: () => 0,
    End: (_, last) => last,
  };

/**
 * The rows, scrolled to the end — the latest messages. A new row keeps a list scrolled to the end at the end and leaves
 * one scrolled up in place; a new filter scrolls to the end and brings the chosen row, when it stayed, into view.
 */
function OutlineList({
  showMessage,
  rows,
  filter,
}: {
  showMessage: (seq: number) => void;
  rows: readonly OutlineRow[];
  filter: Filter;
}) {
  const t = useTranslations('shell.panel.outline');
  const format = useFormatter();
  const [chosen, setChosen] = useState<number | null>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const atEnd = useRef(true);

  useLayoutEffect(() => {
    const list = listRef.current;
    if (list === null) return;
    list.scrollTop = list.scrollHeight;
    atEnd.current = true;
    list
      .querySelector('[aria-current="true"]')
      ?.scrollIntoView({ block: 'nearest' });
  }, [filter]);

  useLayoutEffect(() => {
    const list = listRef.current;
    if (list !== null && atEnd.current) list.scrollTop = list.scrollHeight;
  }, [rows.length]);

  const show = (seq: number): void => {
    setChosen(seq);
    showMessage(seq);
  };

  const moveFocus = (event: KeyboardEvent<HTMLUListElement>): void => {
    const step = ROW_KEYS[event.key];
    if (step === undefined || listRef.current === null) return;
    const buttons = Array.from(listRef.current.querySelectorAll('button'));
    const at = buttons.findIndex((button) => button === document.activeElement);
    if (at === -1) return;
    event.preventDefault();
    buttons[step(at, buttons.length - 1)]?.focus();
  };

  // Tab enters on the chosen row, else on the last one.
  const tabStop = rows.some((row) => row.seq === chosen)
    ? chosen
    : rows[rows.length - 1]?.seq;

  return (
    <ul
      ref={listRef}
      role="list"
      aria-label={t('list')}
      onKeyDown={moveFocus}
      onScroll={(event) => {
        const list = event.currentTarget;
        atEnd.current =
          list.scrollTop + list.clientHeight >= list.scrollHeight - 2;
      }}
      className="flex min-h-0 flex-1 flex-col overflow-y-auto"
    >
      {rows.map((row) => {
        const text = rowText(row);
        const author = t(row.author === 'user' ? 'you' : 'chat');
        const time = formatListTime(format, row.at);
        const attachment = row.files.length > 0;
        return (
          <li key={row.seq}>
            <button
              type="button"
              tabIndex={row.seq === tabStop ? 0 : -1}
              aria-current={row.seq === chosen ? 'true' : undefined}
              aria-label={t('row', {
                author,
                time,
                text: text ?? t('noText'),
                attachment: String(attachment),
              })}
              onClick={() => show(row.seq)}
              className="hover:bg-state-hover aria-[current=true]:bg-state-active focus-visible:ring-ring flex h-7 w-full items-center gap-2 rounded-md px-2 text-left outline-none focus-visible:ring-2 focus-visible:ring-inset touch:h-10"
            >
              <span className="text-muted-foreground w-10 shrink-0 text-caption">
                {author}
              </span>
              <span
                className={cn(
                  'min-w-0 flex-1 truncate text-ui',
                  text === null ? 'text-muted-foreground' : 'text-foreground',
                )}
              >
                {text ?? t('noText')}
              </span>
              {attachment && (
                <PaperclipIcon
                  aria-hidden
                  className="text-subtle-foreground size-3.5 shrink-0"
                />
              )}
              <span className="text-muted-foreground shrink-0 text-caption tabular-nums">
                {time}
              </span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}
