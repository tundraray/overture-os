'use client';

import { CircleXIcon } from 'lucide-react';
import { useEffect, useId, useRef } from 'react';
import { useFormatter, useTranslations } from 'use-intl';

import { messagePath, trackerApi } from '@overture-os/client';
import { threadPath, type TrackerRun } from '@overture-os/contracts';

import { Button } from '../../button';
import { ConversationStateGlyph } from '../../conversation-state';
import { formatListTime, formatMonthOf } from '../../formats';
import { useReloadOnAnyChange } from '../../lib/shell/use-reload-on-any-change';
import { LinkRow, PlainRow } from '../../link-row';
import { plainLine } from '../../plain-line';
import { Skeleton } from '../../skeleton';
import { TabReloadError } from '../../tab-state';
import { useNow } from '../../use-now';
import { usePagedResource } from '../../use-resource';
import { cn } from '../../utils';

import { runGroups, type RunGroup } from './run-groups';
import { useRunProblem } from './use-run-problem';

/** The runs before the last one, the latest first; nothing when there are none. */
export function PreviousRuns({
  taskId,
  lastRunId,
}: {
  taskId: string;
  lastRunId: string;
}) {
  const t = useTranslations('tracker.run');
  const now = useNow();
  const headingId = useId();
  const sectionRef = useRef<HTMLElement>(null);

  const list = usePagedResource(
    async (cursor) => {
      const { runs, nextCursor } = await trackerApi.runs(taskId, cursor);
      return { items: runs, nextCursor };
    },
    taskId,
    'tracker',
  );

  // Reading again starts from the first page and would drop the rows opened after it.
  useReloadOnAnyChange(() => {
    if (!list.loadedMore) list.reload();
  });

  const runs = list.items.filter((run) => run.id !== lastRunId);
  // How many rows stood when "Show more" was pressed: focus goes to the first link after them.
  const shownBefore = useRef<number | null>(null);

  useEffect(() => {
    const before = shownBefore.current;
    if (before === null || runs.length <= before) return;

    shownBefore.current = null;
    const rows = Array.from(sectionRef.current?.querySelectorAll('li') ?? []);

    rows
      .slice(before)
      .map((row) => row.querySelector('a'))
      .find((link) => link !== null)
      ?.focus();
  }, [runs.length]);

  if (list.status === 'ready' && runs.length === 0) return null;

  return (
    <section
      ref={sectionRef}
      aria-labelledby={headingId}
      className="flex flex-col"
    >
      <h3
        id={headingId}
        className="flex min-h-8 items-center px-1 text-ui font-medium"
      >
        {t('previous')}
      </h3>
      {list.status === 'loading' && <RowsSkeleton />}
      {(list.status === 'error' || list.error !== undefined) && (
        <TabReloadError onRetry={list.reload} />
      )}
      {runGroups(runs, now).map((group) => (
        <Group key={group.key} group={group} now={now} />
      ))}
      {list.loadMoreError !== undefined && (
        <TabReloadError onRetry={list.loadMore} />
      )}
      {list.loadMoreError === undefined && list.nextCursor !== null && (
        <Button
          variant="ghost"
          size="sm"
          className="self-start"
          disabled={list.loadingMore}
          onClick={() => {
            shownBefore.current = runs.length;
            list.loadMore();
          }}
        >
          {t('showMore')}
        </Button>
      )}
    </section>
  );
}

function Group({ group, now }: { group: RunGroup; now: Date }) {
  const t = useTranslations('tracker.run');
  const format = useFormatter();
  const headingId = useId();
  return (
    <>
      <h4
        id={headingId}
        className="mt-3 h-6 px-1 text-caption leading-6 text-subtle-foreground first-letter:uppercase"
      >
        {group.recent
          ? t('recent')
          : formatMonthOf(format, group.runs[0].at, now)}
      </h4>
      <ul aria-labelledby={headingId} className="flex flex-col">
        {group.runs.map((run) => (
          <RunRow key={run.id} run={run} now={now} />
        ))}
      </ul>
    </>
  );
}

/** The first line of the run's answer, or why it has none, and its day; the row opens the answer in its chat. */
function RunRow({ run, now }: { run: TrackerRun; now: Date }) {
  const t = useTranslations('tracker.run');
  const tThread = useTranslations('shell.thread.state');
  const format = useFormatter();
  const problem = useRunProblem()(run);
  const { conversation, answer, unread } = run;

  const outcome =
    problem ?? (answer === null ? t('noAnswer') : plainLine(answer.text));

  const text =
    conversation?.deleted === true
      ? t('chatDeletedMark', { text: outcome })
      : outcome;

  const time = formatListTime(format, run.at, now);

  const row = (
    <>
      <span className="sr-only">
        {t('rowName', { text, time, unread: String(unread) })}
      </span>
      <span aria-hidden className="flex min-w-0 items-center gap-2">
        <span className="flex size-4 shrink-0 items-center justify-center">
          {unread && (
            <ConversationStateGlyph
              state="new_answer"
              label={tThread('new_answer')}
            />
          )}
          {problem !== null && (
            <CircleXIcon className="size-3.5 text-destructive" />
          )}
        </span>
        <span
          className={cn(
            'min-w-0 flex-1 truncate text-ui',
            problem === null ? 'text-foreground' : 'text-destructive',
          )}
        >
          {text}
        </span>
        <span className="shrink-0 text-caption text-muted-foreground tabular-nums">
          {time}
        </span>
      </span>
    </>
  );

  if (conversation === null || conversation.deleted) {
    return <PlainRow>{row}</PlainRow>;
  }

  return (
    <LinkRow
      href={
        answer === null
          ? threadPath(conversation.id)
          : messagePath(conversation.id, answer.seq)
      }
    >
      {row}
    </LinkRow>
  );
}

function RowsSkeleton() {
  return (
    <div aria-busy className="flex flex-col gap-4 px-1 py-3">
      <Skeleton aria-hidden className="h-4 w-3/5" />
      <Skeleton aria-hidden className="h-4 w-2/5" />
    </div>
  );
}
