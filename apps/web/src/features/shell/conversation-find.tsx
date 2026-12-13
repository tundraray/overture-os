'use client';

import {
  useEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactElement,
} from 'react';
import { ArrowDownIcon, ArrowUpIcon, SearchIcon, XIcon } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useStore } from 'zustand';
import { MarkedTextView } from '@/components/marked-text';
import { ShimmerLabel } from '@/components/surfaces';
import { Button } from '@/components/ui/button';
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip';
import {
  matchKey,
  type SearchState,
  type SearchStore,
} from '@/features/search/search-store';
import { focusShellTarget } from '@/lib/focus';
import { useMainViewState } from '@/lib/shell/main-view-state';
import { useShellServices } from '@/lib/shell/shell-services';

/**
 * EL-10: the find bar over the feed of the conversation in the main area (chat-elements KD-5). The bar is open while
 * the find store's conversation is the one on screen; the feed leaving that conversation closes it.
 */
export function ConversationFind() {
  const { conversationFind } = useShellServices();
  const { mainRemoteId } = useMainViewState();
  const scoped = useStore(conversationFind, (state) => state.threadId);

  useEffect(() => {
    if (scoped !== null && scoped !== mainRemoteId)
      conversationFind.scope(null);
  }, [conversationFind, scoped, mainRemoteId]);

  if (scoped === null || scoped !== mainRemoteId) return null;
  return <FindBar find={conversationFind} />;
}

/** One of the bar's 28 px icon buttons with its name in a tooltip (conversation-find.md, Accessibility). */
function BarButton({
  label,
  keys,
  disabled,
  onClick,
  children,
}: {
  label: string;
  keys: string;
  disabled: boolean;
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
      <TooltipContent side="bottom">{label}</TooltipContent>
    </Tooltip>
  );
}

function FindBar({ find }: { find: SearchStore }) {
  const t = useTranslations('shell.find');
  const { feedTargets } = useShellServices();
  const state = useStore(find);
  // Read while rendering, before the field takes focus (the opener focuses it): where focus goes back when the bar closes.
  const [returnTo] = useState(() => document.activeElement);
  // A press on the field focuses it to place the caret there; only the openers' focus selects its text.
  const pressed = useRef(false);

  const { status, matches, nextCursor, loadingMore, openedKey } = state;
  const index = matches.findIndex((match) => matchKey(match) === openedKey);
  const opened = index === -1 ? null : matches[index];
  const ready = status === 'ready' && opened !== null;
  const canOlder = ready && (index + 1 < matches.length || nextCursor !== null);
  const canNewer = ready && index > 0;

  const openAt = (at: number): void => {
    const match = find.getState().matches[at];
    if (match !== undefined) find.open(match, at + 1);
  };

  // ↑ and Enter: the next match of the list, newest first; past the loaded ones the next page comes in first.
  const older = async (): Promise<void> => {
    if (!canOlder || loadingMore) return;
    if (index + 1 >= matches.length) await find.loadMore();
    openAt(index + 1);
  };

  const newer = (): void => {
    if (canNewer) openAt(index - 1);
  };

  const close = (): void => {
    find.scope(null);
    // The mark goes and the feed stays where it is (conversation-find.md, «Закрыта»).
    feedTargets.open(null);
    if (returnTo instanceof HTMLElement && returnTo.isConnected)
      returnTo.focus();
    else focusShellTarget('composer');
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
      // conversation-find.md: a level-2 overlay 400 px at the column's right edge, the full column less 16 px a side
      // below 640 px, 8 px under the header; it does not scroll with the feed.
      className="absolute top-2 right-4 left-4 z-10 flex flex-col rounded-lg border bg-popover px-2 py-1 text-popover-foreground shadow-md duration-(--duration-fast) animate-in fade-in-0 focus-within:ring-2 focus-within:ring-ring motion-reduce:animate-none max-md:top-[calc(var(--page-top,0px)+0.5rem)] @min-[40rem]:left-auto @min-[40rem]:w-[400px]"
    >
      <div className="flex h-9 items-center gap-1">
        <SearchIcon
          aria-hidden
          className="size-4 shrink-0 text-muted-foreground"
        />
        <input
          type="search"
          data-shell-focus="conversation-find"
          aria-label={t('open')}
          placeholder={t('open')}
          value={state.query}
          // Opening again over an open bar keeps its text selected, to type a new query over it.
          onPointerDown={(event) => {
            pressed.current = document.activeElement !== event.currentTarget;
          }}
          onFocus={(event) => {
            if (!pressed.current) event.currentTarget.select();
            pressed.current = false;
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
        <BarButton
          label={t('previous')}
          keys="Enter"
          disabled={!canOlder}
          onClick={() => void older()}
        >
          <ArrowUpIcon aria-hidden />
        </BarButton>
        <BarButton
          label={t('next')}
          keys="Shift+Enter"
          disabled={!canNewer}
          onClick={newer}
        >
          <ArrowDownIcon aria-hidden />
        </BarButton>
        <BarButton
          label={t('close')}
          keys="Escape"
          disabled={false}
          onClick={close}
        >
          <XIcon aria-hidden />
        </BarButton>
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
        <ShimmerLabel className="text-muted-foreground">
          {t('searching')}
        </ShimmerLabel>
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
