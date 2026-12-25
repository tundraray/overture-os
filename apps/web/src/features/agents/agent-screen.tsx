'use client';

import { usePathname } from 'next/navigation';
import { AgentChat } from '@/features/agents/agent-chat';
import { ShellLink } from '@/components/shell-link';
import { ThreadNotice } from '@/components/thread-notice';
import {
  useFeedRetry,
  useFeedSelector,
} from '@/features/chat/feed/feed-context';
import { isDeepAgentRun, selectAgent } from '@/features/chat/feed/to-feed';
import { agentPath, parseShellRoute } from '@/lib/shell-route';

/**
 * UXRD Screen 3 under the agent's `AgentFeedProvider`: the agent's chat as a page. A deep agent's chosen tab is the
 * page's address, so "Back" returns to the previous one. A missing agent is MC-15, any other failed read MC-16.
 */
export function AgentScreen() {
  const agent = useFeedSelector((state) => selectAgent(state.view), null);
  const loadError = useFeedSelector((state) => state.loadError, null);
  const route = parseShellRoute(usePathname());
  const { retrying, retry } = useFeedRetry();

  if (!retrying && loadError === 'not_found')
    return <ThreadNotice variant="agent-not-found" />;
  if (!retrying && loadError === 'failed')
    return <ThreadNotice variant="agent-load-error" onRetry={retry} />;

  const tasksTab =
    agent !== null &&
    isDeepAgentRun(agent) &&
    route.kind === 'agent' &&
    route.tab === 'tasks';
  return (
    <AgentChat
      view={tasksTab ? 'tasks' : 'activity'}
      tabProps={
        agent === null
          ? undefined
          : (view) => ({
              nativeButton: false,
              render: (
                <ShellLink
                  href={agentPath(
                    agent.agentId,
                    view === 'tasks' ? 'tasks' : undefined,
                  )}
                />
              ),
            })
      }
    />
  );
}
