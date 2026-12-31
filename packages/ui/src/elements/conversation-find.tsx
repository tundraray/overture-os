'use client';

import { ArrowDownIcon, ArrowUpIcon, SearchIcon, XIcon } from 'lucide-react';
import {
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type KeyboardEvent,
  type ReactElement,
} from 'react';
import { useTranslations } from 'use-intl';

import {
  matchKey,
  type SearchState,
  type SearchStore,
} from '@overture-os/client';

import { Button } from './button';
import { MarkedTextView } from './marked-text';
import { Tooltip, TooltipContent, TooltipTrigger } from './tooltip';

const FIELD_TARGET = 'conversation-find';

export function openConversationFind(
  store: SearchStore,
  threadId: string,
): void {
  if (store.getState().threadId !== threadId) store.scope(threadId);

  // A palette command restores its opener's focus before the field takes it.
  requestAnimationFrame(() => {
    const field = document.querySelector<HTMLInputElement>(
      `[data-shell-focus="${FIELD_TARGET}"]`,
    );

    if (field !== null) {
      field.focus({ preventScroll: true });
      field.select();
    }
  });
}

export function ConversationFindButton({
  shortcut,
  onClick,
}: {
  shortcut: string;
  onClick: () => void;
}) {
  const t = useTranslations('shell.find');
  return (
    <FindButton
      label={t('open')}
      hint={t('openTooltip', { shortcut })}
      keys="Control+F Meta+F"
      onClick={onClick}
    >
      <SearchIcon aria-hidden className="size-4 touch:size-5" />
    </FindButton>
  );
}

type FindBarProps = {
  store: SearchStore;
  onClose?: () => void;
  focusFallback: () => void;
};

export function ConversationFind({
  threadId,
  ...bar
}: FindBarProps & { threadId: string | null }) {
  const { store } = bar;

  const state = useSyncExternalStore(
    store.subscribe,
    store.getState,
    store.getInitialState,
  );

  const scoped = state.threadId;

  useEffect(() => {
    if (scoped !== null && scoped !== threadId) store.scope(null);
  }, [store, scoped, threadId]);

  if (scoped === null || scoped !== threadId) return null;

  return (
    <div className="@container relative z-10 shrink-0 py-2 max-md:top-(--page-top,0px)">
      <FindBar key={scoped} state={state} {...bar} />
    </div>
  );
}

function FindButton({
  label,
  hint = label,
  keys,
  disabled,
  onClick,
  children,
}: {
  label: string;
  hint?: string;
  keys: string;
  disabled?: boolean;
  onClick: () => void;
  children: ReactElement;
}) {
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            variant="ghost"
            size="icon-sm"
            className="shrink-0 text-subtle-foreground hover:text-muted-foreground"
            aria-label={label}
            aria-keyshortcuts={keys}
            disabled={disabled}
            onClick={onClick}
          />
        }
      >
        {children}
      </TooltipTrigger>
      <TooltipContent side="bottom">{hint}</TooltipContent>
    </Tooltip>
  );
}

function FindBar({
  store: find,
  state,
  onClose,
  focusFallback,
}: FindBarProps & { state: SearchState }) {
  const t = useTranslations('shell.find');
  // Read while rendering, before the field takes focus (the opener focuses it): where focus goes back when the bar closes.
  const [returnTo] = useState(() => document.activeElement);
  // A press on the field focuses it to place the caret there; only the openers' focus selects its text.
  const field = useRef<HTMLInputElement>(null);
  const keepSelection = useRef(false);

  const { status, matches, nextCursor, loadingMore, openedKey } = state;
  const index = matches.findIndex((match) => matchKey(match) === openedKey);
  const opened = index === -1 ? null : matches[index];
  const ready = status === 'ready' && opened !== null;
  const canOlder = ready && (index + 1 < matches.length || nextCursor !== null);
  const canNewer = ready && index > 0;

  const focusField = (): void => {
    if (field.current === null || document.activeElement === field.current) {
      return;
    }

    keepSelection.current = true;
    field.current.focus({ preventScroll: true });
  };

  const openAt = (at: number): void => {
    const match = find.getState().matches[at];
    if (match !== undefined) find.open(match, at + 1);
  };

  // ↑ and Enter: the next match of the list, newest first; past the loaded ones the next page comes in first.
  const older = async (): Promise<void> => {
    if (!canOlder || loadingMore) return;

    focusField();

    if (index + 1 >= matches.length) {
      await find.loadMore();
      if (find.getState().openedKey !== openedKey) return;
    }

    openAt(index + 1);
  };

  const newer = (): void => {
    if (!canNewer) return;

    focusField();
    openAt(index - 1);
  };

  const close = (): void => {
    find.scope(null);
    onClose?.();

    if (returnTo instanceof HTMLElement && returnTo.isConnected) {
      returnTo.focus({ preventScroll: true });
    } else {
      focusFallback();
    }
  };

  const onKeyDown = (event: KeyboardEvent<HTMLElement>): void => {
    if (event.key === 'Escape') {
      event.preventDefault();
      close();
    }
  };

  const onFieldKeyDown = (event: KeyboardEvent<HTMLInputElement>): void => {
    if (event.key !== 'Enter' || event.nativeEvent.isComposing) return;

    event.preventDefault();
    if (status === 'failed') find.retry();
    else if (event.shiftKey) newer();
    else void older();
  };

  return (
    <div
      role="search"
      aria-label={t('open')}
      onKeyDown={onKeyDown}
      className="mx-4 flex flex-col rounded-lg border bg-popover px-2 py-1 text-popover-foreground shadow-md duration-(--duration-fast) animate-in fade-in-0 focus-within:ring-2 focus-within:ring-ring motion-reduce:animate-none @min-[40rem]:ml-auto @min-[40rem]:w-[400px]"
    >
      <div className="flex h-9 items-center gap-1">
        <SearchIcon
          aria-hidden
          className="size-4 shrink-0 text-muted-foreground"
        />
        <input
          type="search"
          data-shell-focus={FIELD_TARGET}
          ref={field}
          aria-label={t('open')}
          placeholder={t('open')}
          value={state.query}
          // Opening again over an open bar keeps its text selected, to type a new query over it.
          onPointerDown={(event) => {
            keepSelection.current =
              document.activeElement !== event.currentTarget;
          }}
          onFocus={(event) => {
            if (!keepSelection.current) event.currentTarget.select();

            keepSelection.current = false;
          }}
          onChange={(event) => find.setQuery(event.target.value)}
          onKeyDown={onFieldKeyDown}
          className="min-w-0 flex-1 bg-transparent px-1 text-ui text-foreground outline-none placeholder:text-muted-foreground [&::-webkit-search-cancel-button]:hidden"
        />
        <Counter
          find={state}
          current={index + 1}
          className="shrink-0 text-caption tabular-nums"
        />
        <FindButton
          label={t('previous')}
          keys="Enter"
          disabled={!canOlder}
          onClick={() => void older()}
        >
          <ArrowUpIcon aria-hidden />
        </FindButton>
        <FindButton
          label={t('next')}
          keys="Shift+Enter"
          disabled={!canNewer}
          onClick={newer}
        >
          <ArrowDownIcon aria-hidden />
        </FindButton>
        <FindButton label={t('close')} keys="Escape" onClick={close}>
          <XIcon aria-hidden />
        </FindButton>
      </div>
      {opened?.snippet != null && (
        <p className="truncate px-1 pb-1 text-caption text-muted-foreground">
          <MarkedTextView {...opened.snippet} />
        </p>
      )}
    </div>
  );
}

/**
 * The counter: the opened match's number of all loaded ones, «+» while more can come; the search's word while it runs,
 * «No matches», or the failure in `--destructive`. A polite status, so each step is heard (Accessibility).
 */
function Counter({
  find,
  current,
  className,
}: {
  find: SearchState;
  current: number;
  className: string;
}) {
  const t = useTranslations('shell.find');
  const { status, matches, nextCursor } = find;
  const total = matches.length;
  const values = { current, total };
  return (
    <span role="status" aria-live="polite" className={className}>
      {status === 'loading' && (
        <span className="shimmer text-muted-foreground">{t('searching')}</span>
      )}
      {status === 'failed' && (
        <span className="text-destructive">{t('failed')}</span>
      )}
      {status === 'ready' && total === 0 && (
        <span className="text-muted-foreground">{t('none')}</span>
      )}
      {status === 'ready' && total > 0 && current > 0 && (
        <>
          <span aria-hidden className="text-muted-foreground">
            {t(nextCursor === null ? 'count' : 'countMore', values)}
          </span>
          <span className="sr-only">{t('announce', values)}</span>
        </>
      )}
    </span>
  );
}
