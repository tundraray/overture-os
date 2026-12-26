'use client';

import { useLocale, useTranslations } from 'next-intl';
import { Share2 } from 'lucide-react';
import type { AgentNode } from '@overture-os/contracts';
import {
  agentStatusView,
  type AgentStatusView,
} from '@/components/agent-status';
import { SubagentRow } from '@/components/assistant-ui/elements/subagent-list';
import { useOpenAgent } from '@/features/chat/feed/feed-context';
import { subtreeWaits } from '@/features/chat/feed/to-feed';
import { useSecondsSince } from '@/hooks/use-seconds-since';
import { agentDescription } from '@/i18n/builtin-name';
import { formatRunMinutes } from '@/i18n/formats';

/** The icon of a conversation's sub-agents: their tree, their panel tab and the Overview's widget. */
export const AGENT_ICON = Share2;

/** The status an agent is shown with: waiting while it or an agent under it waits for the user. */
export const shownStatus = (node: AgentNode): AgentStatusView =>
  subtreeWaits(node) ? 'awaiting_confirmation' : agentStatusView(node);

/**
 * An agent of the conversation as a row: its status, its name — a button that opens its chat — its run time, and why a
 * queued agent waits under it. The time of an agent at work ticks, a finished one's is its total.
 */
export function AgentRow({ node }: { node: AgentNode }) {
  return node.finishedAt === null ? (
    <LiveRow node={node} />
  ) : (
    <Row
      node={node}
      seconds={
        (Date.parse(node.finishedAt) - Date.parse(node.createdAt)) / 1000
      }
    />
  );
}

/** An agent still at work: its time ticks here only, so the row alone re-renders. */
function LiveRow({ node }: { node: AgentNode }) {
  return (
    <Row node={node} seconds={useSecondsSince(Date.parse(node.createdAt))} />
  );
}

function Row({ node, seconds }: { node: AgentNode; seconds: number }) {
  const locale = useLocale();
  const tFormats = useTranslations('formats');
  const tAgents = useTranslations('agents');
  const status = shownStatus(node);
  return (
    <SubagentRow
      onOpen={useOpenAgent()}
      className="hover:bg-state-hover -mx-1 gap-0 rounded-md px-1 py-1 touch:min-h-10"
      item={{
        kind: 'agent',
        key: node.agentId,
        status,
        name: agentDescription(node, locale),
        agentId: node.agentId,
        aside: {
          kind: 'time',
          time: formatRunMinutes(tFormats, seconds),
          note: status === 'queued' ? tAgents('queuedNote') : null,
        },
      }}
    />
  );
}
