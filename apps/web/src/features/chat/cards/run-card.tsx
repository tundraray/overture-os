'use client';

import {
  createContext,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useFormatter, useLocale, useTranslations } from 'next-intl';
import {
  isStartableKind,
  type AgentNode,
  type AgentStatus as AgentStatusValue,
  type AgentView,
  type RecordKind,
  type RecordSummary,
  type RunOrigin,
  type DeepAgentRunView,
  type TrainingStatus,
} from '@overture-os/contracts';
import {
  ArrowUpRightIcon,
  ChevronDownIcon,
  CircleAlertIcon,
  CircleIcon,
  FlaskConical,
} from 'lucide-react';
import { useStore } from 'zustand';
import { AgentStatus, agentStatusView } from '@/components/agent-status';
import { AgentFeedProvider } from '@/features/agents/agent-feed-provider';
import { useInChat } from '@/features/library/use-in-chat';
import { RecordLabel, useLiveRecord } from '@/features/library/record-label';
import { useShellServices } from '@/features/shell/shell-actions';
import { CompactCard, type OpenCard } from '@/features/chat/cards/compact-card';
import { StateBadge } from '@/components/state-badge';
import { Skeleton } from '@/components/ui/skeleton';
import { Button } from '@/components/ui/button';
import { builtinName } from '@/i18n/builtin-name';
import { formatListTime } from '@/i18n/formats';
import { describeApiError } from '@/lib/api/api-request';
import { useFeed, useFeedSelector } from '@/features/chat/feed/feed-context';
import {
  CollapsibleContent,
  CollapsibleRoot as Collapsible,
  CollapsibleTrigger,
} from '@/features/chat/thread/collapsible-root';
import {
  isDeepAgentRun,
  type RunCardPartData,
  type TestRunCardPartData,
} from '@/features/chat/feed/to-feed';
import {
  changedAfterRun,
  recipientNote,
  recordNamed,
} from '@/features/library/record-rules';
import { logger } from '@/lib/logger';
import {
  NEW_THREAD_TARGET,
  type SeedTarget,
} from '@/features/chat/composer-seed';
import { agentPath, parseShellRoute, recordPath } from '@/lib/shell-route';
import { cn } from '@/lib/utils';

/**
 * A run's nested feed, handed down by the thread that draws the feed: the thread's message list renders the feed
 * widgets, so this row cannot import it without a module cycle through the registry.
 */
export const NestedFeedContext = createContext<
  ((withoutTask: boolean) => ReactNode) | null
>(null);

const LINK_CLASS =
  'text-primary inline-flex shrink-0 items-center gap-1 rounded-sm text-sm leading-5 hover:underline touch:min-h-9';

/**
 * A run is a light row of the feed (agent-run-card.md): one 24 px row along the answer's guide line, the nested
 * feed under it while open. `data-agent-id` sits on the row's button, the focus target of the strip "Conversation agents".
 */
const ROW_CLASS =
  'group/run flex min-h-6 min-w-0 cursor-pointer items-center gap-1.5 rounded-md px-2 text-sm leading-5 touch:min-h-9';
const TRIGGER_CLASS =
  'focus-inset flex min-w-0 items-center gap-1.5 overflow-hidden rounded-sm text-start touch:min-h-9';
/** The name shrinks last and keeps at least 64 px; past that it truncates. */
const NAME_CLASS = 'min-w-16 shrink';

/** The « · » between the parts of the head row. */
function Dot({ className }: { className?: string }) {
  return (
    <span
      aria-hidden
      className={cn('text-subtle-foreground shrink-0', className)}
    >
      ·
    </span>
  );
}

/**
 * The run's nesting level: 0 in the screen's feed, one more inside each nested feed. Each level steps in by 12 px
 * along its own guide line; from the fourth on the indent stops growing (agent-run-card.md).
 */
const RunDepthContext = createContext(0);
const INDENTED_LEVELS = 3;

/**
 * The library record a run goes by (RN-01–RN-03): its origin when the run is the record itself — an
 * agent or a deep agent. A subagent's run and a conversation's root have none of their own.
 */
export function runRecord(agent: Pick<AgentView, 'origin'>): RunOrigin | null {
  return agent.origin !== null && agent.origin.subagent === null
    ? agent.origin
    : null;
}

/**
 * The live row of the record a start call names (data-model design-agents.md, KD-5; `recordNamed`): `undefined`
 * — the list is not read, `null` — no such record, the call starts a temporary agent.
 */
export function useRecordNamed(
  kind: RecordKind,
  name: string,
): RecordSummary | null | undefined {
  const { libraryIndex } = useShellServices();
  const records = useStore(libraryIndex, (state) => state.records);
  return recordNamed(records, kind, name);
}

/**
 * MC-17 "The {kind} changed after the run: now version {version}" (info state), only when the live record
 * is newer than the run's start; never for an unavailable record or an unread list. `children` — the
 * action beside it (the run card's "Run again"; the agent page has none).
 */
export function ChangedAfterRun({
  origin,
  live,
  children,
}: {
  origin: RunOrigin;
  live: RecordSummary | null | undefined;
  children?: ReactNode;
}) {
  const t = useTranslations('agents.run');
  if (live == null || !changedAfterRun(origin, live)) return null;
  return (
    <div
      data-slot="changed-after-run"
      className="flex min-w-0 flex-wrap items-center justify-between gap-2"
    >
      <StateBadge state="info">
        {t('changedAfterRun', { kind: origin.kind, version: live.version })}
      </StateBadge>
      {children}
    </div>
  );
}

/** The conversation the card stands in: the agent page's own one, or the open conversation of the route. */
export function useCardThread(): SeedTarget {
  const pageThread = useFeedSelector(
    (state) =>
      state.view?.kind === 'agent' ? state.view.agent.threadId : null,
    null,
  );
  const route = parseShellRoute(usePathname());
  if (pageThread !== null) return pageThread;
  return route.kind === 'chat' && route.threadId !== undefined
    ? route.threadId
    : NEW_THREAD_TARGET;
}

/**
 * Part 8 with "Run again": the record goes as a chip into this conversation's field; nothing starts before
 * sending. A training tree's conversation has neither: a re-run there would be paid outside the run and its cap.
 */
function RerunLine({ origin }: { origin: RunOrigin }) {
  const live = useLiveRecord(origin.recordId);
  const inChat = useInChat();
  const thread = useCardThread();
  const t = useTranslations('agents.run');
  const inTraining = useFeedSelector(
    (state) => state.view?.training != null,
    false,
  );
  if (inTraining) return null;
  return (
    <ChangedAfterRun origin={origin} live={live}>
      <Button
        type="button"
        variant="outline"
        size="sm"
        onClick={() => {
          // A run's record is never a skill (agent-guidance KD-5).
          if (live == null) return;
          const { id, kind, name } = live;
          if (!isStartableKind(kind)) return;
          inChat({ record: { id, kind, name } }, thread);
        }}
      >
        {t('rerun')}
      </Button>
    </ChangedAfterRun>
  );
}

/**
 * Part 7, plugins MC-22: the first run of a plugin's record in the recipient's conversation names the plugin and
 * its lead. Text only; an agent's run (`labelled`) puts the record label over it.
 */
function RecipientLine({
  origin,
  firstRun,
  labelled,
}: {
  origin: RunOrigin;
  firstRun: boolean;
  labelled: boolean;
}) {
  const live = useLiveRecord(origin.recordId);
  const t = useTranslations('library');
  const note = recipientNote(live, firstRun);
  if (note === null) return null;
  return (
    <div className="flex min-w-0 flex-col gap-0.5">
      {labelled && (
        <RecordLabel
          origin={origin}
          variant="under"
          href={recordPath(origin.recordId)}
        />
      )}
      <p className="text-muted-foreground line-clamp-3 text-xs leading-4">
        {t('definition.recipient', note)}
      </p>
    </div>
  );
}

export type RunCardProps = {
  /** The started agent or deep agent with its subtree. */
  data: RunCardPartData;
};

/** The deep agent is done: the team's subagents it never called can be named (agent-run-card.md, "not called"). */
const RUN_ENDED: ReadonlySet<AgentStatusValue> = new Set([
  'completed',
  'failed',
  'stopped',
]);

/**
 * The light row of agent-run-card.md (FW-09, KD-6): collapsed by default; open, it shows the run's nested feed. The
 * "Deep agent" variant exactly when the node is a deep agent's run, otherwise "Agent". Status changes recolour
 * icons and labels only. A collapsed row mounts nothing under it, so it reads nothing and holds no subscription.
 */
export function RunCard({ data }: RunCardProps) {
  const format = useFormatter();
  const locale = useLocale();
  const t = useTranslations('agents');
  const origin = runRecord(data);
  const record =
    origin === null ? null : { ...origin, name: builtinName(origin, locale) };
  const deepAgent = isDeepAgentRun(data) && record !== null;
  const name = deepAgent ? record.name : data.description;
  const status = agentStatusView(data);
  const [open, setOpen] = useState(false);
  const depth = useContext(RunDepthContext);

  return (
    <Collapsible
      open={open}
      onOpenChange={setOpen}
      data-slot="run-card"
      data-variant={deepAgent ? 'deep-agent' : 'agent'}
      className="flex w-full min-w-0 flex-col"
    >
      {/* A click anywhere on the row outside the link opens it (States, "Collapsed"); the button carries the keyboard. */}
      <div
        className={ROW_CLASS}
        onClick={(event) => {
          if (
            event.target instanceof Element &&
            event.target.closest('a, button') === null
          )
            setOpen((value) => !value);
        }}
      >
        {/* One line at every width: below 640 px the status keeps its icon and the time leaves, so the name keeps its place
            and truncates; the button's name still says both. */}
        <CollapsibleTrigger
          data-agent-id={data.agentId}
          aria-label={t('run.label', {
            name,
            status: t(`status.${status}`),
          })}
          className={TRIGGER_CLASS}
        >
          <AgentStatus
            variant="label"
            status={status}
            className="shrink-0 max-sm:hidden"
          />
          <AgentStatus
            variant="icon"
            status={status}
            className="shrink-0 sm:hidden"
          />
          <Dot className="max-sm:hidden" />
          {deepAgent ? (
            <RecordLabel
              origin={record}
              variant="row"
              showVersion
              className={cn(
                NAME_CLASS,
                'flex-nowrap overflow-hidden *:whitespace-nowrap max-sm:[&>:not(:first-child)]:hidden',
              )}
            />
          ) : (
            <span
              title={data.description}
              className={cn(NAME_CLASS, 'text-foreground truncate font-medium')}
            >
              {data.description}
            </span>
          )}
          {!deepAgent && record !== null && (
            <span
              title={record.name}
              className="text-muted-foreground min-w-0 shrink-[2] truncate max-sm:hidden"
            >
              {record.name}
            </span>
          )}
          <Dot className="max-sm:hidden" />
          <time
            dateTime={data.createdAt}
            className="text-muted-foreground shrink-0 text-xs tabular-nums max-sm:hidden"
          >
            {formatListTime(format, data.createdAt)}
          </time>
        </CollapsibleTrigger>
        <Dot />
        <Link
          href={agentPath(data.agentId)}
          aria-label={
            deepAgent
              ? undefined
              : t('run.openLabel', { description: data.description })
          }
          className={LINK_CLASS}
        >
          {t(deepAgent ? 'run.openRun' : 'run.open')}
          <ArrowUpRightIcon aria-hidden className="size-3.5" />
        </Link>
        {/* Part 5 by tool-call.md, part 1: shown under hover, focus and while open. */}
        <ChevronDownIcon
          aria-hidden
          className={cn(
            'text-subtle-foreground size-3 shrink-0 transition-[opacity,rotate] duration-(--duration-normal) ease-(--ease-out)',
            open
              ? 'rotate-180 opacity-100'
              : 'opacity-0 group-focus-within/run:opacity-100 group-hover/run:opacity-100',
          )}
        />
      </div>
      <CollapsibleContent
        role="group"
        aria-label={t('run.nestedFeed', { name })}
        className={cn(
          'flex min-w-0 flex-col gap-1 overflow-hidden pe-2',
          depth < INDENTED_LEVELS && 'guide-line ms-3',
          'data-open:animate-collapsible-down data-closed:animate-collapsible-up [--tw-duration:var(--duration-fast)]',
        )}
      >
        {deepAgent && data.briefQuestion !== undefined && (
          <p className="text-muted-foreground text-sm leading-5">
            {data.briefQuestion}
          </p>
        )}
        {record !== null && (
          <RecipientLine
            origin={record}
            firstRun={data.firstRun}
            labelled={!deepAgent}
          />
        )}
        {record !== null && <RerunLine origin={record} />}
        <RunDepthContext.Provider value={depth + 1}>
          <AgentFeedProvider agentId={data.agentId} nested>
            <RunFeed withoutTask={deepAgent} />
            {deepAgent && (
              <NotCalledRows agentId={data.agentId} status={data.status} />
            )}
          </AgentFeedProvider>
        </RunDepthContext.Provider>
      </CollapsibleContent>
    </Collapsible>
  );
}

/** The skeleton of three lines shows 150 ms after the row opens, so a quick read does not flash it (States, "Loading"). */
function RunFeedSkeleton() {
  const [shown, setShown] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setShown(true), 150);
    return () => clearTimeout(timer);
  }, []);
  if (!shown) return null;
  return (
    <div aria-hidden className="flex flex-col gap-1.5 py-1">
      <Skeleton className="h-4 w-11/12" />
      <Skeleton className="h-4 w-4/5" />
      <Skeleton className="h-4 w-3/5" />
    </div>
  );
}

/**
 * The run's feed under the open row (FR-03, Flow 3): the agent's feed store around it reads on mount and follows the
 * live stream. A failed first read is MC-10 with "Try again", which reads the run again.
 */
function RunFeed({ withoutTask }: { withoutTask: boolean }) {
  const feed = useFeed();
  if (feed === null)
    throw new Error('RunFeed must be used inside a FeedProvider');
  const t = useTranslations('agents.run');
  const loaded = useFeedSelector((state) => state.loaded, false);
  const loadError = useFeedSelector((state) => state.loadError, null);
  // "Try again" shows the loading state until the read settles; the store keeps its error meanwhile.
  const [retrying, setRetrying] = useState(false);
  const nestedFeed = useContext(NestedFeedContext);

  if (loadError !== null && !retrying)
    return (
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 py-1 text-sm leading-5">
        <span className="flex min-w-0 items-center gap-1.5">
          <CircleAlertIcon
            aria-hidden
            className="text-destructive size-3.5 shrink-0"
          />
          <span>{t('loadFailed')}</span>
        </span>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={() => {
            setRetrying(true);
            void feed.load().finally(() => setRetrying(false));
          }}
        >
          {t('retry')}
        </Button>
      </div>
    );
  if (!loaded || retrying) return <RunFeedSkeleton />;
  if (nestedFeed === null)
    throw new Error('A run row must be drawn inside a thread');
  return nestedFeed(withoutTask);
}

/**
 * The deep agent's `DeepAgentRunView` for part 10, read while the row is open after the run ended and again when its
 * status changes. `null` until the first answer and after a failed read: the part then stays away, and the failure
 * goes to the log.
 */
function useEndedRun(
  agentId: string,
  status: AgentStatusValue,
): DeepAgentRunView | null {
  const { apiClient } = useShellServices();
  const [run, setRun] = useState<DeepAgentRunView | null>(null);
  const ended = RUN_ENDED.has(status);
  useEffect(() => {
    if (!ended) return;
    // An answer that arrives after a newer read started, or after the row closed, is dropped.
    let current = true;
    apiClient.getRun(agentId).then(
      (view) => {
        if (current) setRun(view);
      },
      (error: unknown) => {
        logger.warn('deep agent run read failed', {
          ...describeApiError(error),
          agentId,
          status,
        });
        if (current) setRun(null);
      },
    );
    return () => {
      current = false;
    };
  }, [apiClient, agentId, status, ended]);
  return ended ? run : null;
}

const NO_CHILDREN: readonly AgentNode[] = [];

/**
 * Part 10 "not called": after the deep agent's run ended, the team's subagents it never started, under the steps;
 * not links. A step the nested feed already has but the run's read does not counts as called as well.
 */
function NotCalledRows({
  agentId,
  status,
}: {
  agentId: string;
  status: AgentStatusValue;
}) {
  const t = useTranslations('agents.run');
  const run = useEndedRun(agentId, status);
  const children = useFeedSelector(
    (state) => state.view?.children ?? NO_CHILDREN,
    NO_CHILDREN,
  );
  if (run === null) return null;
  const called = new Set(
    [...run.steps, ...children].flatMap((step) =>
      step.origin?.subagent == null ? [] : [step.origin.subagent],
    ),
  );
  const notCalled = run.team.filter((member) => !called.has(member.name));
  if (notCalled.length === 0) return null;
  return (
    <ul className="flex flex-col">
      {notCalled.map((member) => (
        <li
          key={member.name}
          className="flex h-6 min-w-0 items-center gap-1.5 overflow-hidden px-2 text-sm leading-5 transition-[height] duration-(--duration-fast) starting:h-0 motion-reduce:transition-none touch:h-9"
        >
          <CircleIcon
            aria-hidden
            className="text-muted-foreground size-3.5 shrink-0"
          />
          <span className="text-muted-foreground min-w-0 truncate font-medium">
            {member.name}
          </span>
          <span className="text-muted-foreground shrink-0">
            {t('notCalled')}
          </span>
        </li>
      ))}
    </ul>
  );
}

/**
 * The test run in the feed (compact-card.md, «Проверка, обучение»; CT-06, MC-14): the trainer's work on the agent from
 * the conversation's `training.run`. While it runs the line names the step; then it gives the last judged round of the
 * card. «Открыть» opens the conversation's one tab «Test».
 */
export function TestRunCompact({
  data,
  onOpen,
}: {
  data: TestRunCardPartData;
  onOpen: OpenCard;
}) {
  const t = useTranslations('chat.testRun.card');
  const tAgents = useTranslations('agents');
  const run = useFeedSelector(
    (state) =>
      state.view?.kind === 'thread' ? (state.view.training?.run ?? null) : null,
    null,
  );
  if (run === null) return null;
  // Only the last card follows the run; an earlier one keeps its rounds' result.
  const status: TrainingStatus = !data.last
    ? 'done'
    : run.phase === 'working'
      ? 'running'
      : run.phase === 'ended'
        ? run.status
        : 'done';
  const name = run.agent?.name ?? '';
  const [fixRound] = data.rounds;
  const title =
    data.first || fixRound === undefined
      ? t('title', { named: run.agent === null ? 'no' : 'yes', name })
      : t('fixTitle', { fix: fixRound.number - 1, name });
  const judged = data.rounds.findLast(
    (round) => round.passed !== null && round.total !== null,
  );
  const working = status === 'running';
  const line = working
    ? run.step === null
      ? tAgents('trainingStatus.running')
      : t('now', { task: run.step })
    : judged === undefined || judged.passed === null || judged.total === null
      ? tAgents(
          status === 'failed'
            ? 'trainingStatus.failedNoReason'
            : status === 'stopped' && run.capped
              ? 'trainingStatus.capped'
              : `trainingStatus.${status}`,
        )
      : judged.number === 1
        ? t('firstRound', { passed: judged.passed, total: judged.total })
        : t('fixRound', {
            fix: judged.number - 1,
            passed: judged.passed,
            total: judged.total,
          });
  return (
    <CompactCard
      Icon={FlaskConical}
      name={title}
      line={line}
      state={working ? 'working' : 'default'}
      onOpen={onOpen}
    />
  );
}
