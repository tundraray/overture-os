'use client';

import { threadPath } from '@overture-os/contracts';
import { useLogger } from '../../app-platform';
import { focusShellTarget } from '../../focus';
import { THREAD_LINK_ATTRIBUTE } from '../../history-focus';
import { useShellServices } from '../../lib/shell/shell-services';
import { useShownSearch } from '../../lib/shell/use-shown-search';
import { ShellLink } from '../../shell-link';
import { useSidebar } from '../../sidebar';
import { isFinePointer } from '../../use-media-query';
import { Button } from '../../button';
import { Input } from '../../input';
import {
  useRef,
  useLayoutEffect,
  type ReactNode,
  type KeyboardEvent,
  type MouseEvent,
  type RefObject,
} from 'react';
import type { ConversationMatch } from '@overture-os/contracts';
import { RotateCwIcon, SearchIcon, XIcon } from 'lucide-react';
import { useTranslations } from 'use-intl';
import { Skeleton } from '../../skeleton';
import { useNow } from '../../use-now';
import {
  isSearchActive,
  matchKey,
  type SearchState,
  type SearchStore,
} from '@overture-os/client';
import { SEARCH_RESULT_ATTRIBUTE, SearchResult } from '../../search-result';

const SEARCH_RESULT_SELECTOR = `[${SEARCH_RESULT_ATTRIBUTE}]`;

/** Rows of the first-search skeleton (UXRD Screen 5, the first search running). */
const SKELETON_ROWS = ['a', 'b', 'c'] as const;

const resultLinksOf = (root: HTMLElement | null): HTMLElement[] =>
  root === null
    ? []
    : Array.from(root.querySelectorAll<HTMLElement>(SEARCH_RESULT_SELECTOR));

/**
 * SR-01 and SR-02: the search field above the conversation list and, while it holds a searchable text, the
 * matches in the list's place. State lives in the shell's search store (KD-7), so the field, the matches and the
 * opened match outlive navigation and the mobile drawer.
 */
export function ConversationSearch({ children }: { children: ReactNode }) {
  const store = useShellServices().search;
  const t = useTranslations('shell.search');
  const state = useShownSearch(store);
  const { query } = state;
  const active = isSearchActive(state);
  const rootRef = useRef<HTMLDivElement>(null);

  const listScrollTop = useRef(0);
  useLayoutEffect(() => {
    const scroller = rootRef.current?.closest<HTMLElement>(
      '[data-sidebar="content"]',
    );
    if (scroller === null || scroller === undefined) return;
    if (active) {
      listScrollTop.current = scroller.scrollTop;
      scroller.scrollTop = 0;
    } else {
      scroller.scrollTop = listScrollTop.current;
    }
  }, [active]);

  const onFieldKeyDown = (event: KeyboardEvent<HTMLInputElement>): void => {
    if (event.key === 'Escape' && query !== '') {
      // The drawer closes on Esc too: a field with text takes the key for itself.
      event.preventDefault();
      event.stopPropagation();
      store.clear();
      return;
    }
    if (event.key === 'ArrowDown') {
      const first = resultLinksOf(rootRef.current)[0];
      if (first === undefined) return;
      event.preventDefault();
      first.focus();
    }
  };

  return (
    <>
      <div ref={rootRef} className="flex flex-col">
        <div role="search" className="relative px-2">
          <SearchIcon
            aria-hidden
            className="pointer-events-none absolute top-1/2 left-4 size-4 -translate-y-1/2 text-subtle-foreground"
          />
          <Input
            type="search"
            value={query}
            aria-label={t('label')}
            placeholder={t('label')}
            autoComplete="off"
            spellCheck={false}
            onChange={(event) => store.setQuery(event.target.value)}
            onKeyDown={onFieldKeyDown}
            className="focus-inset h-(--sidebar-row) bg-sidebar pr-8 pl-7.5 [&::-webkit-search-cancel-button]:appearance-none"
          />
          {query !== '' && (
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label={t('clear')}
              className="absolute top-1/2 right-2.5 size-6 -translate-y-1/2 touch:size-9"
              onClick={() => {
                store.clear();
                rootRef.current?.querySelector('input')?.focus();
              }}
            >
              <XIcon aria-hidden />
            </Button>
          )}
        </div>
        {active && (
          <SearchMatches store={store} state={state} rootRef={rootRef} />
        )}
      </div>
      <div hidden={active} className={active ? undefined : 'flex flex-col'}>
        {children}
      </div>
    </>
  );
}

type SearchMatchesProps = {
  store: SearchStore;
  state: SearchState;
  rootRef: RefObject<HTMLDivElement | null>;
};

/** What the `status` region reads (UXRD Accessibility, announcements). */
function statusKey(
  state: Pick<SearchState, 'status' | 'matches' | 'loadingMore'>,
): 'searching' | 'found' | 'empty' | null {
  if (state.status === 'loading' || state.loadingMore) return 'searching';
  if (state.status !== 'ready') return null;
  return state.matches.length > 0 ? 'found' : 'empty';
}

/** SR-02 with the states of UXRD Screen 5: first-search skeleton, matches, nothing found, error, next page. */
function SearchMatches({ store, rootRef, state }: SearchMatchesProps) {
  const t = useTranslations('shell.search');
  const now = useNow();
  const {
    status,
    matches,
    nextCursor,
    loadingMore,
    loadMoreFailed,
    openedKey,
  } = state;
  const announced = statusKey(state);
  const logger = useLogger();
  const { isMobile, setOpenMobile } = useSidebar();
  // A match in a message or a tool result: the feed focuses its target (search-result.md, opening).
  // A title match opens its conversation as usual, like a conversation link (UXRD 7.4).
  const focusAfterOpen = (
    match: ConversationMatch,
    event: MouseEvent<HTMLElement>,
  ): void => {
    if (isMobile) {
      setOpenMobile(false);
      if (match.place === 'title') focusShellTarget('page-title', logger);
      return;
    }
    if (match.place !== 'title' || event.detail === 0) return;
    focusShellTarget(isFinePointer() ? 'composer' : 'page-title', logger);
  };
  const onListKeyDown = (event: KeyboardEvent<HTMLElement>): void => {
    const target = event.target;
    if (!(target instanceof HTMLElement)) return;
    const links = resultLinksOf(rootRef.current);
    const index = links.indexOf(target);
    if (index === -1) return;
    if (event.key === 'ArrowUp' && index === 0) {
      event.preventDefault();
      rootRef.current?.querySelector('input')?.focus();
      return;
    }
    const last = links.length - 1;
    const nextIndex = {
      ArrowDown: Math.min(index + 1, last),
      ArrowUp: index - 1,
      Home: 0,
      End: last,
    }[event.key];
    if (nextIndex === undefined) return;
    event.preventDefault();
    links[nextIndex]?.focus();
  };

  return (
    <div className="flex flex-col pt-2">
      <p role="status" className="sr-only">
        {announced === null ? '' : t(announced)}
      </p>
      {status === 'failed' && <SearchError onRetry={() => store.retry()} />}
      {status === 'loading' && matches.length === 0 && <MatchSkeleton />}
      {status === 'ready' && matches.length === 0 && (
        <div className="flex flex-col items-center px-4 py-6 text-center text-ui">
          <p className="text-foreground">{t('empty')}</p>
          <p className="text-muted-foreground">{t('emptyHint')}</p>
        </div>
      )}
      {status !== 'failed' && matches.length > 0 && (
        <ul
          aria-label={t('results')}
          className="flex flex-col gap-2 px-2"
          onKeyDown={onListKeyDown}
        >
          {matches.map((match, index) => {
            const key = matchKey(match);
            return (
              <SearchResult
                key={key}
                match={match}
                opened={key === openedKey}
                now={now}
                link={
                  <ShellLink
                    {...{ [THREAD_LINK_ATTRIBUTE]: '' }}
                    href={threadPath(match.threadId)}
                    onClick={(event) => {
                      store.open(match, index + 1);
                      focusAfterOpen(match, event);
                    }}
                  />
                }
              />
            );
          })}
        </ul>
      )}
      {status === 'ready' && nextCursor !== null && (
        <div className="px-2 py-2">
          {loadingMore ? (
            <MatchSkeleton />
          ) : loadMoreFailed ? (
            <SearchError onRetry={() => void store.loadMore()} />
          ) : (
            <Button
              variant="ghost"
              size="sm"
              className="w-full"
              onClick={() => void store.loadMore()}
            >
              {t('showMore')}
            </Button>
          )}
        </div>
      )}
    </div>
  );
}

function SearchError({ onRetry }: { onRetry: () => void }) {
  const t = useTranslations('shell.search');
  return (
    <div className="flex flex-col items-start gap-2 px-4 py-2 text-ui">
      <p role="alert">{t('failed')}</p>
      <Button variant="outline" size="sm" onClick={onRetry}>
        <RotateCwIcon aria-hidden />
        {t('retry')}
      </Button>
    </div>
  );
}

/** Three rows the height of a match: title, where, two snippet lines (search-result.md, Loading). */
function MatchSkeleton() {
  return (
    <div aria-hidden className="flex flex-col gap-2 px-4">
      {SKELETON_ROWS.map((row) => (
        <div key={row} className="flex flex-col gap-1 py-1.5">
          <Skeleton className="h-4 w-3/5" />
          <Skeleton className="h-3 w-2/5" />
          <Skeleton className="h-3.5 w-full" />
          <Skeleton className="h-3.5 w-4/5" />
        </div>
      ))}
    </div>
  );
}
