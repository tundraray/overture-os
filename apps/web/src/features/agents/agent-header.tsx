'use client';

import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  type RefObject,
} from 'react';
import { useRouter } from 'next/navigation';
import { useLocale, useTranslations } from 'next-intl';
import { useStore } from 'zustand';
import {
  ThreadsErrorCodeSchema,
  type AgentPageView,
  type AgentStatus as AgentStatusValue,
  type ConversationTraining,
  type RecordSummary,
  type RunOrigin,
} from '@overture-os/contracts';
import {
  CircleStopIcon,
  MoreHorizontalIcon,
  RotateCcwIcon,
  type LucideIcon,
} from 'lucide-react';
import { toast } from 'sonner';
import { AgentStatus, agentStatusView } from '@/components/agent-status';
import { runRecord } from '@/features/chat/cards/launch-context';
import { useLiveRecord } from '@/features/library/record-label';
import { useLeaveThenGo } from '@/features/library/use-in-chat';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Skeleton } from '@/components/ui/skeleton';
import { isApiRequestError } from '@/lib/api/api-request';
import { useFeed, useFeedSelector } from '@/features/chat/feed/feed-context';
import type { FeedStore } from '@/features/chat/feed/feed-store';
import { selectAgent } from '@/features/chat/feed/to-feed';
import { focusAfterNewChat, focusShellTarget } from '@/lib/focus';
import { describeLibraryError } from '@/features/library/library-errors';
import { useShellServices } from '@/lib/shell/shell-services';
import { agentPath, recordPath } from '@/lib/shell-route';
import { agentDescription } from '@/i18n/builtin-name';
import type { AgentsTranslator } from '@/i18n/catalog';

/**
 * MC-11 and KD-6: the one control of the header, by status (UXRD Screen 3, control by status); its
 * label is `agents.header.{name}` and its failure `agents.header.{name}Failed`.
 */
type Control = {
  name: 'stop' | 'restart';
  Icon: LucideIcon;
};

const STOP: Control = { name: 'stop', Icon: CircleStopIcon };

const RESTART: Control = { name: 'restart', Icon: RotateCcwIcon };

const CONTROL_BY_STATUS: Record<AgentStatusValue, Control> = {
  working: STOP,
  awaiting_confirmation: STOP,
  interrupted: STOP,
  completed: RESTART,
  failed: RESTART,
  stopped: RESTART,
};

/**
 * The control an agent's chat offers. Of a training tree only the trainer of a test run has one, and only "Stop": the
 * run is stopped whole, and the server refuses a restart inside a training.
 */
function controlOf(
  status: AgentStatusValue,
  training: ConversationTraining,
): Control | null {
  const control = CONTROL_BY_STATUS[status];
  if (training === null) return control;
  const runsTest = training.testRun && training.isRoot;
  return runsTest && control === STOP ? STOP : null;
}

/**
 * Runs the header's command: success needs nothing more (the store re-reads); a failure — 409
 * `NOT_FINISHED`, `PARENT_FINISHED` and `START_REFUSED` included — shows its notice and re-reads the real
 * status. The store has already logged the failure with its kind, code and `agentId`.
 */
async function runControl(
  feed: FeedStore,
  notify: (error: unknown) => void,
  run: () => Promise<void>,
): Promise<void> {
  try {
    await run();
  } catch (error) {
    notify(error);
    await feed.load();
  }
}

/**
 * RN-03, MC-17: what "Start over" of a library run says and whether it can go. The new start takes
 * the live version; a record gone from the read list cannot start. An unread list says nothing yet.
 */
function restartHint(
  t: AgentsTranslator,
  record: RunOrigin | null,
  live: RecordSummary | null | undefined,
): { text: string; blocked: boolean } | null {
  if (record === null || live === undefined) return null;
  if (live === null)
    return {
      text: t('header.restartUnavailable', { kind: record.kind }),
      blocked: true,
    };
  return {
    text: t('header.restartVersion', { version: live.version }),
    blocked: false,
  };
}

/**
 * The one control button of an agent's chat, by its status, and the notices of its failure. The button is a single
 * element that changes its label, so focus stays on it after "Stop" (UXRD, focus order). In a container narrower than
 * 448 px the control is in the «⋯» menu. No optimistic status: it follows what the store read.
 */
function AgentControl({
  agent,
  titleRef,
  onRestarted,
}: {
  agent: AgentPageView['agent'];
  /** Takes the focus of a control that is gone. */
  titleRef: RefObject<HTMLElement | null>;
  /** The agent "Start over" started. */
  onRestarted: (agentId: string) => void;
}) {
  const feed = useFeed();
  if (feed === null)
    throw new Error('AgentControl must be used inside AgentFeedProvider');

  const router = useRouter();
  const t = useTranslations('errors');
  const tAgents = useTranslations('agents');
  const training = useFeedSelector(
    (state) => state.view?.training ?? null,
    null,
  );
  // One command at a time: a second press while the first is in flight does nothing.
  const busy = useRef(false);

  const control = controlOf(agent.status, training);
  const hadControl = useRef(false);
  useLayoutEffect(() => {
    const had = hadControl.current;
    hadControl.current = control !== null;
    // A stopped test run has no control left: focus that was on "Stop" goes to the title.
    if (had && control === null && document.activeElement === document.body)
      titleRef.current?.focus();
  }, [control, titleRef]);
  const record = runRecord(agent);
  const live = useLiveRecord(record?.recordId ?? null);
  const hint = control === RESTART ? restartHint(tAgents, record, live) : null;
  const hintId = useId();
  const leaveThenGo = useLeaveThenGo();

  /** KD-6 toast; a refused start (409 `START_REFUSED`) says why by MC-16 and offers the record when it is the model. */
  const notifyFailure = (error: unknown): void => {
    if (
      control === RESTART &&
      record !== null &&
      isApiRequestError(error) &&
      error.code === ThreadsErrorCodeSchema.enum.START_REFUSED
    ) {
      const refused = describeLibraryError(t, error, {
        where: 'restart',
        kind: record.kind,
        own: live?.mine === true,
      });
      const open = () =>
        leaveThenGo(() => router.push(recordPath(record.recordId)));
      toast.error(
        refused.text,
        refused.open
          ? { action: { label: tAgents('header.open'), onClick: open } }
          : undefined,
      );
      return;
    }
    if (control !== null) toast.error(tAgents(`header.${control.name}Failed`));
  };

  const onControl = (): void => {
    if (control === null || busy.current || hint?.blocked === true) return;
    busy.current = true;
    const run =
      control === STOP
        ? () => feed.stop()
        : async () => {
            onRestarted((await feed.restart()).agentId);
          };
    void runControl(feed, notifyFailure, run).finally(() => {
      busy.current = false;
    });
  };

  if (control === null) return null;
  return (
    <>
      {hint !== null && (
        <span id={hintId} className="sr-only">
          {hint.text}
        </span>
      )}
      <Button
        variant="outline"
        size="sm"
        className="ml-auto hidden @md:inline-flex"
        onClick={onControl}
        disabled={hint?.blocked === true}
        title={hint?.text}
        aria-describedby={hint === null ? undefined : hintId}
      >
        <control.Icon aria-hidden />
        {tAgents(`header.${control.name}`)}
      </Button>
      <DropdownMenu>
        <DropdownMenuTrigger
          render={
            <Button
              variant="ghost"
              size="icon"
              className="ml-auto size-8 shrink-0 @md:hidden touch:size-11 [&_svg]:size-4.5"
              aria-label={tAgents('header.menu')}
              aria-haspopup="menu"
            />
          }
        >
          <MoreHorizontalIcon aria-hidden />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-auto min-w-45">
          <DropdownMenuItem
            onClick={onControl}
            disabled={hint?.blocked === true}
          >
            <control.Icon aria-hidden />
            <span className="flex min-w-0 flex-col">
              {tAgents(`header.${control.name}`)}
              {/* A touch screen has no tooltip: the menu shows the hint under the label. */}
              {hint !== null && (
                <span className="text-muted-foreground text-caption">
                  {hint.text}
                </span>
              )}
            </span>
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </>
  );
}

/**
 * AV-01: the agent page's header content in place of HD-03 — the agent's description as `h1`, the status
 * label and the control on the right. Below 768 px the status lives in the meta line.
 */
export function AgentHeader() {
  const router = useRouter();
  const { feedTargets, agentFocus } = useShellServices();
  const locale = useLocale();
  const agent = useFeedSelector((state) => selectAgent(state.view), null);
  const title = agent === null ? null : agentDescription(agent, locale);
  const loadError = useFeedSelector((state) => state.loadError, null);
  const titleRef = useRef<HTMLHeadingElement>(null);

  const agentId = agent?.agentId ?? null;
  // UXRD, focus order: an opened agent page takes focus like an opened conversation (composer with a
  // fine pointer, `h1` with a coarse one); the agent a "Start over" opened always focuses its `h1`.
  useEffect(() => {
    if (agentId === null) return;
    if (agentFocus.take(agentId)) {
      focusShellTarget('page-title');
      return;
    }
    // An opened search match or link takes focus itself, on its message in the feed.
    if (feedTargets.getState().target !== null) return;
    focusAfterNewChat();
  }, [agentId, agentFocus, feedTargets]);

  return (
    <div className="@container flex min-w-0 flex-1 items-center gap-2">
      <h1
        ref={titleRef}
        tabIndex={-1}
        data-shell-focus="page-title"
        aria-busy={agent === null && loadError === null ? true : undefined}
        className="min-w-0 shrink truncate px-1 text-ui font-medium outline-none"
      >
        {title !== null && <span title={title}>{title}</span>}
        {agent === null && loadError === null && (
          <Skeleton aria-hidden className="h-4 w-40" />
        )}
      </h1>
      {agent !== null && (
        <>
          <AgentStatus
            variant="label"
            status={agentStatusView(agent)}
            className="hidden md:inline-flex"
          />
          <AgentControl
            agent={agent}
            titleRef={titleRef}
            onRestarted={(nextAgentId) => {
              agentFocus.put(nextAgentId);
              router.push(agentPath(nextAgentId));
            }}
          />
        </>
      )}
    </div>
  );
}

/**
 * The first row of a sub-agent's tab: its name, status and the control. "Start over" opens the new agent's tab in the
 * same panel, and this one stays. `name` stands until the agent is read.
 */
export function AgentTabHeader({ name }: { name: string }) {
  const { panel } = useShellServices();
  const threadId = useStore(panel, (state) => state.threadId);
  const locale = useLocale();
  const agent = useFeedSelector((state) => selectAgent(state.view), null);
  const title = agent === null ? name : agentDescription(agent, locale);
  const titleRef = useRef<HTMLHeadingElement>(null);
  return (
    <div className="@container flex min-h-10 shrink-0 items-center gap-2 border-b">
      <h2
        ref={titleRef}
        tabIndex={-1}
        title={title}
        className="text-foreground min-w-0 shrink truncate text-ui font-medium outline-none"
      >
        {title}
      </h2>
      {agent !== null && (
        <>
          <AgentStatus
            variant="label"
            status={agentStatusView(agent)}
            className="shrink-0"
          />
          <AgentControl
            agent={agent}
            titleRef={titleRef}
            onRestarted={(nextAgentId) =>
              panel.open(threadId, {
                kind: 'agent',
                agentId: nextAgentId,
                name: title,
              })
            }
          />
        </>
      )}
    </div>
  );
}
