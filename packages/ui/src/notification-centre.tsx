'use client';

import {
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react';
import { useFormatter, useTranslations } from 'use-intl';
import { BellIcon, RotateCwIcon } from 'lucide-react';
import { toast } from 'sonner';
import type { ConversationState, ThreadListItem } from '@overture-os/contracts';
import type { NotificationCentreStore } from '@overture-os/client';
import { Button } from './button';
import { ShowMoreButton } from './show-more-button';
import { Skeleton } from './skeleton';
import { useNow } from './use-now';
import { nearestSurvivingKey } from './history-focus';
import { ConversationStateGlyph } from './conversation-state';
import { formatListTime } from './formats';
import { useConversationName } from './lib/shell/use-assistant';

const ATTENTION_ROW_ATTRIBUTE = 'data-attention-row';

type RenderThreadLink = (
  thread: ThreadListItem,
  props: {
    'data-attention-row': string;
    'aria-label': string;
    title: string;
    className: string;
    onFocus: () => void;
    children: ReactNode;
  },
) => ReactNode;

/** The groups of the centre in screen order (uxrd AP-09). */
const GROUPS = ['waiting_for_you', 'new_answer', 'failed'] as const;
type Group = (typeof GROUPS)[number];

/** The counts' field of each group. */
const COUNT_OF = {
  waiting_for_you: 'waitingForYou',
  new_answer: 'newAnswer',
  failed: 'failed',
} as const;

/** The loading rows (AP-09, Loading). */
const SKELETON_ROWS = ['a', 'b', 'c', 'd', 'e', 'f'] as const;

const rowSelector = (threadId: string): string =>
  `[${ATTENTION_ROW_ATTRIBUTE}="${CSS.escape(threadId)}"]`;

/** The loaded rows of a group; a row's `stateAt` is set for every state the centre shows. */
function rowsOf(threads: readonly ThreadListItem[], group: Group) {
  return threads.flatMap((thread) =>
    thread.state === group && thread.stateAt !== null
      ? [{ ...thread, state: group, stateAt: thread.stateAt }]
      : [],
  );
}

/**
 * AP-09 (attention-push KD-5): the notification centre in the 1024 px column — «Mark all as read» while there are new
 * answers or failures, then the groups «Waiting for you», «New answers» and «Failed» with their counts and the loaded
 * rows, «Show more» while pages remain, and the states Loading, Empty and Error. It reads nothing itself: the shell's
 * store reads the centre and keeps it current.
 */
export function NotificationCentreView({
  store,
  isShown,
  renderThreadLink,
}: {
  store: NotificationCentreStore;
  /** Whether the user still sees the row's conversation. */
  isShown: (thread: ThreadListItem) => boolean;
  renderThreadLink: RenderThreadLink;
}) {
  const t = useTranslations('notificationCentre');
  const {
    status,
    threads: loaded,
    counts,
    marking,
    nextCursor,
    loadingMore,
    loadMoreFailed,
  } = useSyncExternalStore(
    store.subscribe,
    store.getState,
    store.getInitialState,
  );
  const threads = loaded.filter(isShown);
  const rootRef = useRef<HTMLDivElement>(null);
  const emptyRef = useRef<HTMLParagraphElement>(null);
  const [marked, setMarked] = useState(false);
  // The row whose link last had focus and the ids in screen order then: a row that leaves hands focus on.
  const focused = useRef<string | null>(null);
  const shownIds = useRef<string[]>([]);
  // Set by a successful «Mark all as read»: focus goes to the first waiting row once the centre is read again.
  const focusAfterMark = useRef(false);

  const ids = GROUPS.flatMap((group) =>
    rowsOf(threads, group).map((thread) => thread.id),
  );

  const focusRow = (threadId: string | undefined): void => {
    focused.current = threadId ?? null;
    if (threadId === undefined) emptyRef.current?.focus();
    else
      rootRef.current
        ?.querySelector<HTMLElement>(rowSelector(threadId))
        ?.focus();
  };

  useLayoutEffect(() => {
    const before = shownIds.current;
    shownIds.current = ids;
    if (focusAfterMark.current) {
      focusAfterMark.current = false;
      focusRow(rowsOf(threads, 'waiting_for_you')[0]?.id);
      return;
    }
    const left = focused.current;
    if (left === null || ids.includes(left)) return;
    // Focus went elsewhere before the row left: nothing to hand on.
    if (
      document.activeElement !== null &&
      document.activeElement !== document.body
    ) {
      focused.current = null;
      return;
    }
    focusRow(nearestSurvivingKey(before, left, (id) => ids.includes(id)));
  });

  const markAll = async (): Promise<void> => {
    if (store.getState().marking) return;
    setMarked(false);
    if (!(await store.markAllSeen())) {
      toast.error(t('markFailed'));
      return;
    }
    focusAfterMark.current = true;
    setMarked(true);
  };

  const toMark = counts !== null && counts.newAnswer + counts.failed > 0;

  return (
    <div ref={rootRef} className="flex flex-1 flex-col gap-4">
      <p role="status" className="sr-only">
        {marked ? t('marked') : ''}
      </p>
      {status === 'loading' && <RowsSkeleton />}
      {status === 'error' && (
        <ReadError text={t('loadFailed')} onRetry={store.retry} />
      )}
      {status === 'ready' && ids.length === 0 && (
        <div className="flex flex-1 flex-col items-center justify-center gap-1 text-center text-ui">
          <BellIcon
            aria-hidden
            className="mb-2 size-6 text-subtle-foreground"
          />
          <p
            ref={emptyRef}
            tabIndex={-1}
            className="font-medium text-foreground outline-none"
          >
            {t('empty')}
          </p>
          <p className="max-w-md text-muted-foreground">{t('emptyHint')}</p>
        </div>
      )}
      {status === 'ready' && ids.length > 0 && (
        <>
          {toMark && <MarkAllButton marking={marking} onMark={markAll} />}
          {GROUPS.map((group) => (
            <GroupSection
              key={group}
              group={group}
              count={counts?.[COUNT_OF[group]] ?? 0}
              rows={rowsOf(threads, group)}
              renderThreadLink={renderThreadLink}
              onRowFocus={(id) => {
                focused.current = id;
              }}
            />
          ))}
          <MorePages
            store={store}
            nextCursor={nextCursor}
            loadingMore={loadingMore}
            failed={loadMoreFailed}
          />
        </>
      )}
    </div>
  );
}

/** AP-11: right above the first group, the column's width below 768 px; «Marking…» while it runs, kept in Tab order. */
function MarkAllButton({
  marking,
  onMark,
}: {
  marking: boolean;
  onMark: () => Promise<void>;
}) {
  const t = useTranslations('notificationCentre');
  return (
    <div className="flex justify-end">
      <Button
        variant="outline"
        size="sm"
        className="h-7 text-caption max-md:h-9 max-md:w-full"
        aria-disabled={marking || undefined}
        onClick={() => void onMark()}
      >
        {t(marking ? 'marking' : 'markAll')}
      </Button>
    </div>
  );
}

/** A group with its loaded rows; a group without any loaded row is not shown. */
function GroupSection({
  group,
  count,
  rows,
  onRowFocus,
  renderThreadLink,
}: {
  group: Group;
  count: number;
  renderThreadLink: RenderThreadLink;
  rows: (ThreadListItem & { state: ConversationState; stateAt: string })[];
  onRowFocus: (threadId: string) => void;
}) {
  const t = useTranslations('notificationCentre');
  const now = useNow();
  const format = useFormatter();
  const tThread = useTranslations('shell.thread');
  const conversationName = useConversationName();
  if (rows.length === 0) return null;
  const name = t(`groups.${group}`);
  return (
    <section className="flex flex-col gap-1">
      <h2 className="px-2 text-ui font-semibold">
        <span aria-hidden>
          {name}
          <span className="text-caption font-normal text-muted-foreground">
            {' · '}
            {count}
          </span>
        </span>
        <span className="sr-only">
          {t('groupName', { group: name, count })}
        </span>
      </h2>
      <ul className="flex flex-col gap-0.5">
        {rows.map((thread) => {
          const label = conversationName(thread);
          const time = formatListTime(format, thread.stateAt, now);
          return (
            <li key={thread.id}>
              {renderThreadLink(thread, {
                [ATTENTION_ROW_ATTRIBUTE]: thread.id,
                title: label,
                'aria-label': t('rowName', {
                  title: label,
                  stateMark: tThread(`stateMark.${thread.state}`),
                  time,
                }),
                onFocus: () => onRowFocus(thread.id),
                className:
                  'focus-inset flex w-full h-7 min-w-0 items-center gap-3 rounded-md px-2 text-start text-ui text-foreground hover:bg-state-hover active:bg-state-active max-md:h-10',
                children: (
                  <>
                    <span className="min-w-0 flex-1 truncate">{label}</span>
                    <span className="shrink-0 text-caption text-muted-foreground tabular-nums">
                      {time}
                    </span>
                    <span className="flex w-4 shrink-0 justify-center">
                      <ConversationStateGlyph
                        state={thread.state}
                        label={tThread(`state.${thread.state}`)}
                      />
                    </span>
                  </>
                ),
              })}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/** «Show more» while pages remain; a failed page leaves the rows and offers «Try again» in its place (SB-10). */
function MorePages({
  store,
  nextCursor,
  loadingMore,
  failed,
}: {
  store: NotificationCentreStore;
  nextCursor: string | null;
  loadingMore: boolean;
  failed: boolean;
}) {
  const t = useTranslations('notificationCentre');
  if (nextCursor === null) return null;
  if (loadingMore) return <RowsSkeleton />;
  if (failed)
    return (
      <ReadError text={t('loadFailed')} onRetry={() => void store.loadMore()} />
    );
  return (
    <ShowMoreButton
      label={t('showMore')}
      onLoadMore={() => void store.loadMore()}
    />
  );
}

function ReadError({ text, onRetry }: { text: string; onRetry: () => void }) {
  const t = useTranslations('notificationCentre');
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-3 py-6 text-center text-ui">
      <p role="alert">{text}</p>
      <Button variant="outline" size="sm" onClick={onRetry}>
        <RotateCwIcon aria-hidden />
        {t('retry')}
      </Button>
    </div>
  );
}

/** A group title bar and six rows of 28 px, as the conversation list's skeleton; the screen reader hears MC-14. */
function RowsSkeleton() {
  const t = useTranslations('notificationCentre');
  return (
    <div role="status" className="flex flex-col gap-1">
      <span className="sr-only">{t('loading')}</span>
      <Skeleton aria-hidden className="mx-2 h-4 w-32" />
      {SKELETON_ROWS.map((row) => (
        <div
          key={row}
          aria-hidden
          className="flex h-7 items-center justify-between gap-4 px-2 max-md:h-10"
        >
          <Skeleton className="h-4 w-2/5" />
          <Skeleton className="h-3 w-14" />
        </div>
      ))}
    </div>
  );
}
