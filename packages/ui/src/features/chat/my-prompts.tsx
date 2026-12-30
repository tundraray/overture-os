'use client';

import { STAR_ICON_CLASS } from '../../message-actions';
import { Button } from '../../button';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '../../dialog';
import { Input } from '../../input';
import { cn } from '../../utils';
import { Skeleton } from '../../skeleton';
import {
  USER_SEARCH_DELAY_MS,
  useDebouncedValue,
} from '../../use-debounced-value';
import { MarkedTextView } from '../../marked-text';
import { Segments } from '../../segments';
import { ComposerActionRow } from '../../composer-add-menu';
import { useLogger } from '../../app-platform';
import { useShellServices } from '../../lib/shell/shell-services';
import { useReadErrors } from '../../read-errors';
import { describeApiError } from '@overture-os/client';
import {
  useEffect,
  useEffectEvent,
  useId,
  useRef,
  useState,
  type KeyboardEvent,
  type RefObject,
} from 'react';
import type { PromptHistoryRow } from '@overture-os/contracts';
import { SearchIcon, StarIcon } from 'lucide-react';
import { useFormatter, useTranslations } from 'use-intl';

import { usePagedResource, type PagedResource } from '../../use-resource';
import { formatListTime } from '../../formats';
import { useConversationName } from '../../lib/shell/use-assistant';

/**
 * «Мои промпты» (composer-context PH-01, KD-7; my-prompts.md): the user's sent texts, starred first, searched by the
 * server; a chosen row's text goes to the composer. The body mounts with the open dialog, so each open starts on
 * «All conversations» with an empty search.
 */

type Scope = 'all' | 'thread';

const SCOPES: readonly Scope[] = ['all', 'thread'];

/** Marks a row's button: ↑/↓ move between these, ↓ from the search field goes to the first. */
const ROW_ATTRIBUTE = 'data-prompt-row';

/** How much of the text starts a row's accessible name (my-prompts.md, Accessibility «Список»). */
const ROW_NAME_TEXT_MAX = 80;

export function MyPromptsAction({ onClick }: { onClick: () => void }) {
  const t = useTranslations('chat.composer.prompts');
  return (
    <ComposerActionRow
      icon={StarIcon}
      name={t('name')}
      hint={t('hint')}
      onClick={onClick}
    />
  );
}

export function insertPrompt(
  field: HTMLElement | null,
  current: string,
  text: string,
  setText: (value: string) => void,
) {
  const [start, end] =
    field instanceof HTMLTextAreaElement
      ? [field.selectionStart, field.selectionEnd]
      : [current.length, current.length];
  setText(current.slice(0, start) + text + current.slice(end));
  requestAnimationFrame(() => {
    if (!(field instanceof HTMLTextAreaElement)) return;
    field.focus();
    field.setSelectionRange(start + text.length, start + text.length);
  });
}

type MyPromptsDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The conversation «This conversation» searches; null — a new conversation or one without messages: no segments. */
  threadId: string | null;
  /** A row was chosen: its text, as sent. The dialog closes itself. */
  onChoose: (text: string) => void;
  /** The message field: focus returns there however the dialog closes (UXRD Accessibility «Фокус»). */
  finalFocus: () => HTMLElement | null;
};

export function MyPromptsDialog({
  open,
  onOpenChange,
  threadId,
  onChoose,
  finalFocus,
}: MyPromptsDialogProps) {
  const t = useTranslations('chat.prompts');
  const searchRef = useRef<HTMLInputElement>(null);
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        initialFocus={searchRef}
        finalFocus={finalFocus}
        // The spec's 70 % of the screen on a phone too: it replaces the sheet's own 92 %.
        className="flex max-h-[70dvh] flex-col max-md:max-h-[70dvh]! sm:max-w-160"
      >
        <DialogHeader>
          <DialogTitle className="text-heading font-semibold">
            {t('title')}
          </DialogTitle>
        </DialogHeader>
        <PromptsBody
          searchRef={searchRef}
          threadId={threadId}
          onChoose={(text) => {
            onOpenChange(false);
            onChoose(text);
          }}
        />
      </DialogContent>
    </Dialog>
  );
}

function PromptsBody({
  searchRef,
  threadId,
  onChoose,
}: {
  searchRef: RefObject<HTMLInputElement | null>;
  threadId: string | null;
  onChoose: (text: string) => void;
}) {
  const { apiClient } = useShellServices();
  const t = useTranslations('chat.prompts');
  const [typed, setTyped] = useState('');
  const [scope, setScope] = useState<Scope>('all');
  const q = useDebouncedValue(typed.trim(), USER_SEARCH_DELAY_MS);
  const scopedThread = scope === 'thread' ? (threadId ?? undefined) : undefined;
  const list = usePagedResource(
    async (cursor) => {
      const page = await apiClient.listPrompts({
        q,
        threadId: scopedThread,
        cursor: cursor ?? undefined,
      });
      return { items: page.prompts, nextCursor: page.nextCursor };
    },
    `${scopedThread ?? ''}:${q}`,
    'web-prompts',
    useReadErrors(),
  );
  const listRef = useRef<HTMLDivElement>(null);
  const rows = (): HTMLElement[] => [
    ...(listRef.current?.querySelectorAll<HTMLElement>(`[${ROW_ATTRIBUTE}]`) ??
      []),
  ];

  // my-prompts.md, Accessibility «Клавиатура»: ↓ from the search to the first row, ↑/↓ between rows, ↑ from the first back.
  const onSearchKey = (event: KeyboardEvent<HTMLInputElement>): void => {
    if (event.key !== 'ArrowDown') return;
    const first = rows()[0];
    if (first === undefined) return;
    event.preventDefault();
    first.focus();
  };
  const onListKey = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    const all = rows();
    const at = all.findIndex((row) => row === event.target);
    if (at === -1) return;
    event.preventDefault();
    const next = at + (event.key === 'ArrowDown' ? 1 : -1);
    if (next < 0) searchRef.current?.focus();
    else all[next]?.focus();
  };

  return (
    <div className="flex min-h-0 flex-col gap-3">
      <div className="relative">
        <SearchIcon
          aria-hidden
          className="text-muted-foreground pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2"
        />
        <Input
          ref={searchRef}
          type="search"
          value={typed}
          placeholder={t('search')}
          aria-label={t('search')}
          className="ps-9"
          onChange={(event) => setTyped(event.target.value)}
          onKeyDown={onSearchKey}
        />
      </div>
      {threadId !== null && (
        <Segments
          aria-label={t('scope')}
          items={SCOPES.map((item) => ({
            value: item,
            label: t(`scopes.${item}`),
          }))}
          value={scope}
          onChange={setScope}
          className="flex flex-wrap gap-1"
        />
      )}
      <div
        ref={listRef}
        className="-mx-2 min-h-0 overflow-y-auto px-2"
        onKeyDown={onListKey}
      >
        <PromptsList
          list={list}
          searched={q !== '' || scopedThread !== undefined}
          onChoose={onChoose}
        />
      </div>
    </div>
  );
}

function PromptsList({
  list,
  searched,
  onChoose,
}: {
  list: PagedResource<PromptHistoryRow>;
  /** A search or a narrower place: an empty list is «Nothing found», not «nothing sent yet». */
  searched: boolean;
  onChoose: (text: string) => void;
}) {
  const t = useTranslations('chat.prompts');
  if (list.status === 'loading')
    return (
      <div className="flex flex-col gap-0.5" aria-busy>
        {[0, 1, 2].map((index) => (
          <Skeleton key={index} className="h-14 rounded-md" />
        ))}
      </div>
    );
  if (list.status === 'error')
    return (
      <div
        role="status"
        className="flex flex-col items-center gap-2 py-6 text-ui"
      >
        <p className="text-muted-foreground">{t('loadFailed')}</p>
        <Button variant="outline" size="sm" onClick={list.reload}>
          {t('retry')}
        </Button>
      </div>
    );
  if (list.items.length === 0)
    return searched ? (
      <p
        role="status"
        className="text-muted-foreground py-6 text-center text-ui"
      >
        {t('nothingFound')}
      </p>
    ) : (
      <div className="flex flex-col items-center gap-1 py-6 text-center text-ui">
        <StarIcon aria-hidden className="text-subtle-foreground mb-1 size-6" />
        <p className="text-foreground">{t('empty')}</p>
        <p className="text-muted-foreground">{t('emptyHint')}</p>
      </div>
    );

  const starred = list.items.filter((row) => row.starred);
  const sent = list.items.filter((row) => !row.starred);
  return (
    <div className="flex flex-col gap-3">
      <PromptGroup name={t('starred')} rows={starred} onChoose={onChoose} />
      <PromptGroup name={t('sent')} rows={sent} onChoose={onChoose} />
      {list.nextCursor !== null && <MoreRows list={list} />}
    </div>
  );
}

function PromptGroup({
  name,
  rows,
  onChoose,
}: {
  name: string;
  rows: readonly PromptHistoryRow[];
  onChoose: (text: string) => void;
}) {
  const id = useId();
  if (rows.length === 0) return null;
  return (
    <div role="group" aria-labelledby={id} className="flex flex-col gap-0.5">
      <span id={id} className="text-muted-foreground text-caption font-medium">
        {name}
      </span>
      <ul className="flex flex-col gap-0.5">
        {rows.map((row) => (
          <PromptRow
            key={`${row.threadId}:${row.seq}`}
            row={row}
            onChoose={onChoose}
          />
        ))}
      </ul>
    </div>
  );
}

/** Marks a sent text with the star or takes it off; a refusal is logged and rejects. */
function useSetStar() {
  const { apiClient } = useShellServices();
  const logger = useLogger();
  return async (
    { threadId, seq }: PromptHistoryRow,
    starred: boolean,
  ): Promise<void> => {
    try {
      await (starred ? apiClient.starMessage : apiClient.unstarMessage)(
        threadId,
        seq,
      );
    } catch (error) {
      logger.warn('[web-prompts] star failed', {
        ...describeApiError(error),
        threadId,
        seq,
        starred,
      });
      throw error;
    }
  };
}

/**
 * One sent text: the row inserts it, the star beside it marks it. A changed star stays on this row until the next search
 * or open (my-prompts.md, States); a refused one turns back and says so under the row.
 */
function PromptRow({
  row,
  onChoose,
}: {
  row: PromptHistoryRow;
  onChoose: (text: string) => void;
}) {
  const t = useTranslations('chat.prompts');
  const tStar = useTranslations('chat.star');
  const conversationName = useConversationName();
  const format = useFormatter();
  const setStar = useSetStar();
  const [starred, setStarred] = useState(row.starred);
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  const title = conversationName({
    id: row.threadId,
    title: row.threadTitle,
  });
  const time = formatListTime(format, row.sentAt);
  // The list shows the text on its lines' room: line breaks as spaces, one character each, so the marks stay in place.
  const flat = row.text.replace(/[\r\n]/g, ' ');

  const toggle = async (): Promise<void> => {
    const next = !starred;
    setStarred(next);
    setFailed(false);
    setSaving(true);
    try {
      await setStar(row, next);
    } catch {
      setStarred(!next);
      setFailed(true);
    }
    setSaving(false);
  };

  return (
    <li className="flex flex-col">
      <div className="hover:bg-state-hover flex items-start gap-1 rounded-md">
        <button
          type="button"
          {...{ [ROW_ATTRIBUTE]: '' }}
          aria-label={t('rowName', {
            text: flat.slice(0, ROW_NAME_TEXT_MAX),
            title,
            time,
          })}
          className="focus-inset flex min-w-0 flex-1 flex-col gap-0.5 rounded-md p-2 text-start touch:min-h-11"
          onClick={() => onChoose(row.text)}
        >
          <span className="text-foreground line-clamp-3 text-ui break-words">
            <MarkedTextView text={flat} marks={row.marks} />
          </span>
          <span className="text-muted-foreground truncate text-caption">
            {t('where', { title, time })}
          </span>
        </button>
        <button
          type="button"
          aria-label={tStar('name')}
          aria-pressed={starred}
          disabled={saving}
          className="focus-inset hover:bg-state-hover mt-1 me-1 inline-flex size-7 shrink-0 items-center justify-center rounded-md touch:size-11"
          onClick={() => void toggle()}
        >
          <StarIcon
            aria-hidden
            className={cn('size-4', STAR_ICON_CLASS[starred ? 'on' : 'off'])}
          />
        </button>
      </div>
      {failed && (
        <p role="alert" className="text-destructive px-2 text-caption">
          {tStar('failed')}
        </p>
      )}
    </li>
  );
}

/** «Loading…» at the end of the list: once it comes into view the next page is read; a failure offers «Try again». */
function MoreRows({ list }: { list: PagedResource<PromptHistoryRow> }) {
  const t = useTranslations('chat.prompts');
  const ref = useRef<HTMLParagraphElement>(null);
  const loadOnView = useEffectEvent(() => list.loadMore());
  const failed = list.loadMoreError !== undefined;

  useEffect(() => {
    const line = ref.current;
    if (line === null || failed) return;
    const observer = new IntersectionObserver((records) => {
      if (records.some((record) => record.isIntersecting)) loadOnView();
    });
    observer.observe(line);
    return () => observer.disconnect();
  }, [failed]);

  if (failed)
    return (
      <div
        role="status"
        className="flex items-center justify-center gap-2 py-2 text-ui"
      >
        <span className="text-muted-foreground">{t('loadFailed')}</span>
        <Button variant="outline" size="sm" onClick={list.loadMore}>
          {t('retry')}
        </Button>
      </div>
    );
  return (
    <p ref={ref} className="text-muted-foreground py-2 text-center text-ui">
      {t('loading')}
    </p>
  );
}
