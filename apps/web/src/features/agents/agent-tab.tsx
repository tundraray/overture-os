'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { AgentChat, type AgentView } from '@/features/agents/agent-chat';
import { AgentTabHeader } from '@/features/agents/agent-header';
import { AgentFeedProvider } from '@/features/chat/feed/agent-feed-provider';
import {
  useFeedRetry,
  useFeedSelector,
} from '@/features/chat/feed/feed-context';
import { TabClosed, TabError } from '@/components/tab-state';
import { BesideTabContext, useBesideOpener } from '@/lib/shell/beside-tab';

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
        <AgentTabBody {...props} />
      </AgentFeedProvider>
    </BesideTabContext>
  );
}

function AgentTabBody({ name, onClose }: AgentTabProps) {
  const t = useTranslations('shell.panel');
  const loadError = useFeedSelector((state) => state.loadError, null);
  const { retrying, retry } = useFeedRetry();
  const [view, setView] = useState<AgentView>('activity');

  if (!retrying && loadError === 'not_found')
    return <TabClosed text={t('gone', { item: 'agent' })} onClose={onClose} />;
  if (!retrying && loadError === 'failed')
    return <TabError text={t('loadError')} onRetry={retry} />;

  return (
    <div data-slot="agent-tab" className="flex h-full min-h-0 flex-col gap-2">
      <AgentTabHeader name={name} />
      <div className="min-h-0 flex-1">
        <AgentChat view={view} onView={setView} />
      </div>
    </div>
  );
}
