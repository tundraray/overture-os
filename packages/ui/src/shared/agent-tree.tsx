'use client';

import { ChevronDownIcon, Share2 } from 'lucide-react';
import { useId, useState, type ReactNode } from 'react';
import { useLocale, useTranslations } from 'use-intl';

import { isActive } from '@overture-os/client';
import { LanguageSchema, type AgentNode } from '@overture-os/contracts';

import { agentStatusView, type AgentStatusView } from '../elements';
import {
  agentDescription,
  cn,
  formatRunMinutes,
  useSecondsSince,
} from '../lib';

import { SubagentRow, type OpenAgent } from './subagent-row';

export const subtreeWaits = (node: AgentNode): boolean =>
  node.status === 'awaiting_confirmation' || node.children.some(subtreeWaits);
/** The icon of a conversation's sub-agents: their tree, their panel tab and the Overview's widget. */
export const AGENT_ICON = Share2;

/** The status an agent is shown with: waiting while it or an agent under it waits for the user. */
export const shownStatus = (node: AgentNode): AgentStatusView =>
  subtreeWaits(node) ? 'awaiting_confirmation' : agentStatusView(node);

/**
 * An agent of the conversation as a row: its status, its name — a button that opens its chat — its run time, and why a
 * queued agent waits under it. The time of an agent at work ticks, a finished one's is its total.
 */
export function AgentRow({
  node,
  onOpen,
}: {
  node: AgentNode;
  onOpen: OpenAgent;
}) {
  return node.finishedAt === null ? (
    <LiveRow node={node} onOpen={onOpen} />
  ) : (
    <Row
      onOpen={onOpen}
      node={node}
      seconds={
        (Date.parse(node.finishedAt) - Date.parse(node.createdAt)) / 1000
      }
    />
  );
}

/** An agent still at work: its time ticks here only, so the row alone re-renders. */
function LiveRow({ node, onOpen }: { node: AgentNode; onOpen: OpenAgent }) {
  return (
    <Row
      onOpen={onOpen}
      node={node}
      seconds={useSecondsSince(Date.parse(node.createdAt))}
    />
  );
}

function Row({
  node,
  seconds,
  onOpen,
}: {
  node: AgentNode;
  seconds: number;
  onOpen: OpenAgent;
}) {
  const locale = LanguageSchema.parse(useLocale());
  const tFormats = useTranslations('formats');
  const tAgents = useTranslations('agents');
  const status = shownStatus(node);
  return (
    <SubagentRow
      onOpen={onOpen}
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

function AgentTree({
  nodes,
  onOpen,
}: {
  nodes: readonly AgentNode[];
  onOpen: OpenAgent;
}) {
  return nodes.map((node) => (
    <li key={node.agentId}>
      <AgentRow node={node} onOpen={onOpen} />
      {node.children.length > 0 && (
        <ul className="ps-4">
          <AgentTree onOpen={onOpen} nodes={node.children} />
        </ul>
      )}
    </li>
  ));
}

export const withNested = (nodes: readonly AgentNode[]): AgentNode[] =>
  nodes.flatMap((node) => [node, ...withNested(node.children)]);

function heldKinds(agentCount: number, scriptCount: number) {
  if (scriptCount === 0) return 'agents';

  return agentCount === 0 ? 'scripts' : 'both';
}

export function AgentTreeSection({
  agents,
  openAgent,
  scriptCount = 0,
  children,
}: {
  agents: readonly AgentNode[];
  openAgent: OpenAgent;
  scriptCount?: number;
  children?: ReactNode;
}) {
  const t = useTranslations('chat.conversationAgents');
  const [open, setOpen] = useState(false);
  const listId = useId();
  const all = withNested(agents);
  if (all.length === 0 && scriptCount === 0) return null;

  const holds = heldKinds(all.length, scriptCount);

  const statuses = all.map(shownStatus);

  const summary = (
    [
      [
        'waiting',
        statuses.filter((status) => status === 'awaiting_confirmation').length,
      ],
      ['working', statuses.filter((status) => status === 'working').length],
      // Without agents the heading itself counts the scripts.
      ['scripts', holds === 'both' ? scriptCount : 0],
    ] as const
  )
    .filter(([, count]) => count > 0)
    .map(([key, count]) => t(`summary.${key}`, { count }))
    .join(' · ');

  return (
    <section
      aria-label={t(`region.${holds}`)}
      data-slot="conversation-agents"
      // An open tree gives its height up to the waiting stack, down to the heading and a row.
      className={cn(
        'bg-muted flex w-full min-w-0 flex-col rounded-lg border',
        open ? 'min-h-20' : 'shrink-0',
      )}
    >
      <button
        type="button"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        onClick={() => setOpen((value) => !value)}
        className="text-muted-foreground focus-inset flex h-8 w-full min-w-0 shrink-0 items-center gap-1.5 rounded-lg px-3 text-start text-caption font-medium tabular-nums touch:h-10"
      >
        <AGENT_ICON aria-hidden className="size-3.5 shrink-0" />
        <span className="shrink-0">
          {holds === 'scripts'
            ? t('heading.scripts', { count: scriptCount })
            : t('heading.agents', { count: all.length })}
        </span>{' '}
        <span className="min-w-0 flex-1 truncate text-end font-normal">
          {summary}
        </span>
        <ChevronDownIcon
          aria-hidden
          className={cn(
            'size-3 shrink-0 transition-transform duration-(--duration-fast)',
            open && 'rotate-180',
          )}
        />
      </button>
      {open && (
        <ul id={listId} className="max-h-40 min-h-0 overflow-y-auto px-3 pb-2">
          <AgentTree onOpen={openAgent} nodes={agents} />
          {children}
        </ul>
      )}
    </section>
  );
}

/**
 * The agents of one level with their own children ordered the same way: the waiting first, then the working and
 * queued, then the rest; the newest first in each group.
 */
export function orderAgents(nodes: readonly AgentNode[]): AgentNode[] {
  const group = (node: AgentNode): number => {
    if (subtreeWaits(node)) return 0;

    return isActive(node.status) ? 1 : 2;
  };

  return nodes
    .map((node) => ({ ...node, children: orderAgents(node.children) }))
    .sort(
      (a, b) =>
        group(a) - group(b) ||
        Date.parse(b.createdAt) - Date.parse(a.createdAt),
    );
}
