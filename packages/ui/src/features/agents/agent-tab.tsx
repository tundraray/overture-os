'use client';

import { useEffect, useState } from 'react';
import { useTranslations } from 'use-intl';

import { BesideTabContext, useBesideOpener } from '../../lib/shell/beside-tab';
import { useShellServices } from '../../lib/shell/shell-services';
import { TabError } from '../../panel-read';
import { TabClosed } from '../../tab-state';
import { AgentFeedProvider } from '../chat/feed/agent-feed-provider';
import { useFeedRetry, useFeedSelector } from '../chat/feed/feed-context';

import { AgentChat, type AgentView } from './agent-chat';
import { AgentTabHeader } from './agent-header';

type AgentTabProps = {
  /** The name the row that opened the tab showed, until the agent is read. */
  name: string;
  onClose: () => void;
};

/** A sub-agent's chat as a tab of the panel, live while the tab is on screen. */
export function AgentTab({
  agentId,
  ...props
}: AgentTabProps & { agentId: string }) {
  return (
    <BesideTabContext value={useBesideOpener()}>
      <AgentFeedProvider agentId={agentId}>
        <AgentTabBody agentId={agentId} {...props} />
      </AgentFeedProvider>
    </BesideTabContext>
  );
}

function AgentTabBody({
  agentId,
  name,
  onClose,
}: AgentTabProps & { agentId: string }) {
  const t = useTranslations('shell.panel');
  const loadError = useFeedSelector((state) => state.loadError, null);
  const { retrying, retry } = useFeedRetry();
  const [view, setView] = useState<AgentView>('activity');

  // A place opened in this agent's feed (a search match) leaves the plan for the feed. The feed subscribes only once
  // it is read, so this listener sees the place before the feed takes it.
  const { feedTargets } = useShellServices();

  useEffect(
    () =>
      feedTargets.subscribe(({ target }) => {
        if (
          target?.kind === 'place' &&
          target.source.kind === 'agent' &&
          target.source.agentId === agentId
        ) {
          setView('activity');
        }
      }),
    [feedTargets, agentId],
  );

  if (!retrying && loadError === 'not_found') {
    return <TabClosed text={t('gone', { item: 'agent' })} onClose={onClose} />;
  }
  if (!retrying && loadError === 'failed') {
    return <TabError text={t('loadError')} onRetry={retry} />;
  }

  return (
    <div data-slot="agent-tab" className="flex h-full min-h-0 flex-col gap-2">
      <AgentTabHeader name={name} />
      <div className="min-h-0 flex-1">
        <AgentChat agentId={agentId} view={view} onView={setView} />
      </div>
    </div>
  );
}
