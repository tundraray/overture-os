'use client';

import { usePathname } from 'next/navigation';
import { useTranslations } from 'next-intl';
import type {
  AgentView,
  RecordKind,
  RecordSummary,
  RunOrigin,
} from '@overture-os/contracts';
import { useStore } from 'zustand';
import { useShellServices } from '@/lib/shell/shell-services';
import { StateBadge } from '@/components/state-badge';
import { useFeedSelector } from '@/features/chat/feed/feed-context';
import { changedAfterRun, recordNamed } from '@/features/library/record-rules';
import { NEW_THREAD_TARGET, type SeedTarget } from '@/lib/shell/composer-seed';
import { parseShellRoute } from '@/lib/shell-route';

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

/** The conversation the card stands in: a sub-agent's own one, or the open conversation of the route. */
export function useCardThread(): SeedTarget {
  const agentThread = useFeedSelector(
    (state) =>
      state.view?.kind === 'agent' ? state.view.agent.threadId : null,
    null,
  );
  const route = parseShellRoute(usePathname());
  if (agentThread !== null) return agentThread;
  return route.kind === 'chat' && route.threadId !== undefined
    ? route.threadId
    : NEW_THREAD_TARGET;
}
