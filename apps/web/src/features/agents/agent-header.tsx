'use client';

import {
  AgentHeader,
  AgentControlButton,
  restartRefusalKey,
  agentControlOf,
  STOP,
  RESTART,
  agentDescription,
} from '@overture-os/ui';
import { useLayoutEffect, useRef, type RefObject } from 'react';
import { useRouter } from 'next/navigation';
import { useLocale, useTranslations } from 'next-intl';
import { useStore } from 'zustand';
import {
  ThreadsErrorCodeSchema,
  type AgentPageView,
  type RecordSummary,
  type RunOrigin,
} from '@overture-os/contracts';
import { toast } from 'sonner';
import { runRecord } from '@/features/chat/cards/launch-context';
import { useLiveRecord } from '@/features/library/record-label';
import { useLeaveThenGo } from '@/features/library/use-in-chat';

import { isApiRequestError } from '@/lib/api/api-request';
import { useFeed, useFeedSelector } from '@/features/chat/feed/feed-context';
import type { FeedStore } from '@/features/chat/feed/feed-store';
import { selectAgent } from '@/features/chat/feed/to-feed';
import { describeLibraryError } from '@/features/library/library-errors';
import { useShellServices } from '@/lib/shell/shell-services';
import { recordPath } from '@/lib/shell-route';
import type { AgentsTranslator } from '@/i18n/catalog';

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

  const control = agentControlOf(agent.status, training);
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
    const refusal =
      control === RESTART && isApiRequestError(error)
        ? restartRefusalKey(error.code)
        : null;
    if (refusal) {
      toast.error(tAgents(refusal));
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

  return (
    <AgentControlButton control={control} hint={hint} onControl={onControl} />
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
    <AgentHeader title={title} titleRef={titleRef} agent={agent}>
      {agent && (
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
      )}
    </AgentHeader>
  );
}
