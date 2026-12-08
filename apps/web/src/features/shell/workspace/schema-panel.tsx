'use client';

import { useEffect, useRef, useState } from 'react';
import { Workflow } from 'lucide-react';
import { useFormatter, useTranslations } from 'next-intl';
import type {
  AgentTasksView,
  Confirmation,
  ConversationTraining,
  RecordFocus,
  RecordKind,
} from '@overture-os/contracts';
import { useAgentTasks } from '@/components/session-task-list';
import { DefinitionView } from '@/features/library/definition-view';
import { RecordLabel } from '@/features/library/record-label';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { useResource, type Resource } from '@/hooks/use-resource';
import { isApiRequestError } from '@/lib/api/api-request';
import {
  useFeedSelector,
  useFeedStoreSelector,
} from '@/features/chat/feed/feed-context';
import type { FeedState, FeedStore } from '@/features/chat/feed/feed-store';
import { recordCardOf, selectThreadId } from '@/features/chat/feed/to-feed';
import { formatListTime } from '@/i18n/formats';
import { libraryApi } from '@/features/library/library-api';
import { recordPath } from '@/lib/shell-route';
import { ShellLink } from '@/components/shell-link';

/** Skeleton rows of the loading state (UXRD DA-12: the header and six rows). */
const SKELETON_ROWS = ['w-11/12', 'w-2/3', 'w-5/6', 'w-1/2', 'w-3/4', 'w-2/5'];

const NO_DECISIONS: readonly Confirmation[] = [];

const LINK_CLASS =
  'text-foreground self-start rounded-sm text-sm leading-5 underline underline-offset-2';

/** The record the conversation last touched (KD-6); null off a conversation and while it touched none. */
export const selectFocus = (state: FeedState): RecordFocus | null =>
  state.view?.kind === 'thread' ? state.view.focus : null;
const selectRoot = (state: FeedState): string | null =>
  state.view?.kind === 'thread' ? state.view.chat.rootAgentId : null;
const selectThread = (state: FeedState): string | null =>
  selectThreadId(state.view);
/**
 * A training's own conversation, or a chat with the test run it started: its run, shown on the tab «Test» or
 * «Training» (KD-6).
 */
export const selectRun = (state: FeedState): ConversationTraining => {
  const training = state.view?.training ?? null;
  return training?.isRoot === true || training?.run != null ? training : null;
};

/** The conversation's own task list as the panel's tab «Plan» and its menu «+» read it. */
export type ChatTasks = {
  /** The conversation's root; null off a conversation and before its first read. */
  rootAgentId: string | null;
  tasks: Resource<AgentTasksView>;
  /** «Plan» is in the menu «+»: it comes with the conversation's first task and stays (feed-widgets FW-01). */
  tabShown: boolean;
};

/**
 * The open conversation's task list — its root's list, read once for the shell and re-read on every live change of
 * the conversation (design-task-list.md, KD-5). `feed` is null where the panel is not offered.
 */
export function useChatTasks(feed: FeedStore | null): ChatTasks {
  const rootAgentId = useFeedStoreSelector(feed, selectRoot, null);
  const threadId = useFeedStoreSelector(feed, selectThread, null);
  const tasks = useAgentTasks(rootAgentId, threadId);
  // The root that has had a task in this visit: deleting every task does not take the tab away.
  const [listedRoot, setListedRoot] = useState<string | null>(null);
  const hasTasks = (tasks.data?.tasks.length ?? 0) > 0;
  if (hasTasks && rootAgentId !== null && listedRoot !== rootAgentId)
    setListedRoot(rootAgentId);
  return {
    rootAgentId,
    tasks,
    tabShown: rootAgentId !== null && (hasTasks || listedRoot === rootAgentId),
  };
}

/** The empty state while the conversation touched no record, otherwise the record in focus. */
export function FocusSchema({ focus }: { focus: RecordFocus | null }) {
  const t = useTranslations('shell.schema');
  if (focus === null) {
    return (
      <div className="flex flex-col items-center justify-center gap-2 py-10 text-center">
        <Workflow aria-hidden className="text-muted-foreground size-6" />
        <h3 className="text-foreground text-base leading-6 font-semibold">
          {t('emptyTitle')}
        </h3>
        <p className="text-muted-foreground max-w-xs text-sm leading-5">
          {t('emptyHint')}
        </p>
      </div>
    );
  }
  // A new key per record: nothing of one record's read carries over to the next.
  return <FocusRecord key={focus.recordId} focus={focus} />;
}

type KnownRecord = { kind: RecordKind; name: string };

/**
 * The record in focus, read by `GET /api/library/:id` and read again when the focus time changes (a new edit of
 * the same record, AC-28.2); the version on screen stays until the new one replaces it.
 */
function FocusRecord({ focus }: { focus: RecordFocus }) {
  const t = useTranslations('shell.schema');
  const tLibrary = useTranslations('library');
  const tCard = useTranslations('agents.recordCard');
  const format = useFormatter();
  const record = useResource(
    () => libraryApi.get(focus.recordId),
    focus.recordId,
    'library',
  );
  const { reload } = record;
  const readAt = useRef(focus.at);
  useEffect(() => {
    if (readAt.current === focus.at) return;
    readAt.current = focus.at;
    reload();
  }, [focus.at, reload]);

  // Name and kind for "was deleted or closed to you": the last read in this panel, else the conversation's last card.
  const decisions = useFeedSelector(
    (state) => state.view?.decisions ?? NO_DECISIONS,
    NO_DECISIONS,
  );
  const [lastRead, setLastRead] = useState<KnownRecord | null>(null);
  if (
    record.data !== undefined &&
    (lastRead?.name !== record.data.name || lastRead.kind !== record.data.kind)
  ) {
    setLastRead({ kind: record.data.kind, name: record.data.name });
  }

  if (record.status === 'loading') return <SchemaSkeleton />;
  if (record.status === 'error' || record.data === undefined) {
    const known = lastRead ?? knownFromCards(decisions, focus.recordId);
    if (
      isApiRequestError(record.error) &&
      record.error.kind === 'not_found' &&
      known !== null
    ) {
      return (
        <p className="text-muted-foreground py-6 text-center text-sm leading-5">
          {t('gone', known)}
        </p>
      );
    }
    return (
      <div className="flex flex-col items-center gap-3 py-6 text-center">
        <p className="text-foreground text-sm leading-5">{t('loadError')}</p>
        <Button variant="outline" size="sm" onClick={reload}>
          {t('retry')}
        </Button>
      </div>
    );
  }

  const data = record.data;
  const changedHere = focus.action === 'created' || focus.action === 'changed';
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-col gap-0.5">
        <RecordLabel variant="row" summary={data} />
        <span className="text-muted-foreground text-xs leading-4 font-medium">
          {tLibrary('kind', { kind: data.kind })}
          {changedHere && (
            <>
              {' · '}
              {tCard(
                focus.action === 'created' ? 'created' : 'changedOutcome',
                { time: formatListTime(format, focus.at) },
              )}
            </>
          )}
        </span>
      </div>
      <DefinitionView
        definition={data}
        missingRights={data.missingRights}
        variant="schema"
      />
      <ShellLink href={recordPath(data.id)} className={LINK_CLASS}>
        {t('openInLibrary')}
      </ShellLink>
    </div>
  );
}

/** The record's name and kind on the conversation's latest card that names it; null when no card does. */
function knownFromCards(
  decisions: readonly Confirmation[],
  recordId: string,
): KnownRecord | null {
  const card = decisions
    .map(recordCardOf)
    .findLast(
      (candidate) => candidate !== null && candidate.recordId === recordId,
    );
  const shown = card?.next ?? card?.previous;
  return card == null || shown == null
    ? null
    : { kind: card.kind, name: shown.name };
}

function SchemaSkeleton() {
  return (
    <div aria-busy className="flex flex-col gap-3">
      <Skeleton className="h-5 w-1/2" />
      {SKELETON_ROWS.map((width) => (
        <Skeleton key={width} className={`h-4 ${width}`} />
      ))}
    </div>
  );
}
