'use client';

import { useLocale } from 'next-intl';
import { type AgentPageView, type RunOrigin } from '@overture-os/contracts';
import {
  ChangedAfterRun,
  runRecord,
} from '@/features/chat/cards/launch-context';
import { RecordLabel, useLiveRecord } from '@/features/library/record-label';

import { AgentMetaLine, builtinName } from '@overture-os/ui';
import {
  useFeedSelector,
  useOpenAgent,
} from '@/features/chat/feed/feed-context';
import { recordPath } from '@/lib/shell-route';

/**
 * AV-02, MC-8: the first line of an agent's feed — model, start time and where the agent came
 * from: the parent agent, whose name opens its chat, when the parent is not the conversation's root (A-2);
 * a deep agent names its record instead (A-1; deep-agents MC-21). No tokens, no cost (AC-13.2). An agent from the
 * library gets the second line of RN-03 below.
 */
export function AgentMeta({ agent }: { agent: AgentPageView['agent'] }) {
  const record = runRecord(agent);
  const openAgent = useOpenAgent();
  const trainerId = useFeedSelector(
    (state) => state.view?.training?.trainingId ?? null,
    null,
  );
  const line = (
    <AgentMetaLine agent={agent} openAgent={openAgent} trainerId={trainerId} />
  );
  if (record === null) return line;
  return (
    <div className="flex min-w-0 flex-col gap-1">
      {line}
      <AgentRecordLine origin={record} />
    </div>
  );
}

/**
 * RN-03: the record label with the start version, the name linking to the record page; MC-17 "changed after
 * the run" under it without a button of its own — the agent restarts only by "Start over".
 */
function AgentRecordLine({ origin }: { origin: RunOrigin }) {
  const live = useLiveRecord(origin.recordId);
  const locale = useLocale();
  return (
    <>
      <RecordLabel
        origin={{ ...origin, name: builtinName(origin, locale) }}
        variant="under"
        showVersion
        href={recordPath(origin.recordId)}
      />
      <ChangedAfterRun origin={origin} live={live} />
    </>
  );
}
