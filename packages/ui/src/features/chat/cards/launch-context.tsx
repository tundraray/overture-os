'use client';

import { useTranslations } from 'use-intl';
import type {
  AgentView,
  RecordKind,
  RecordSummary,
  RunOrigin,
} from '@overture-os/contracts';
import { useStore } from 'zustand';
import type { SeedTarget } from '@overture-os/client';
import {
  useChatPlace,
  useConversationFeed,
} from '../../../lib/shell/main-view-state';
import { useShellServices } from '../../../lib/shell/shell-services';
import { StateBadge } from '../../../state-badge';
import {
  useFeed,
  useFeedSelector,
  useFeedStoreSelector,
} from '../feed/feed-context';
import { changedAfterRun, recordNamed } from '../../library/record-rules';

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
 * is newer than the run's start; never for an unavailable record or an unread list.
 */
export function ChangedAfterRun({
  origin,
  live,
}: {
  origin: RunOrigin;
  live: RecordSummary | null | undefined;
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
    </div>
  );
}

/** The conversation the card stands in: a sub-agent's own one, or the one on screen. */
export function useCardThread(): SeedTarget {
  const agentThread = useFeedSelector(
    (state) =>
      state.view?.kind === 'agent' ? state.view.agent.threadId : null,
    null,
  );
  const place = useChatPlace();
  return agentThread ?? place;
}

/** The project of the conversation the card stands in; a sub-agent's card stands in its main conversation. */
export function useCardProject(): string | null {
  const own = useFeed();
  const main = useConversationFeed();
  const inAgent = useFeedSelector(({ view }) => view?.kind === 'agent', false);
  return useFeedStoreSelector(
    inAgent ? main : own,
    ({ view }) => (view?.kind === 'thread' ? view.projectId : null),
    null,
  );
}
