'use client';

import {
  useEffect,
  useEffectEvent,
  useMemo,
  useRef,
  type ReactNode,
} from 'react';
import { useFormatter, useLocale, useTranslations } from 'next-intl';
import type { AgentNode } from '@overture-os/contracts';
import { CircleXIcon } from 'lucide-react';
import {
  agentStatusView,
  type AgentStatusView,
} from '@/components/agent-status';
import { DocumentMarkdown } from '@/features/chat/cards/notepad-document';
import {
  SubagentList,
  type SubagentItem,
} from '@/components/assistant-ui/elements/subagent-list';
import { useFeedSelector } from '@/features/chat/feed/feed-context';
import {
  isActive,
  launchNodesOf,
  subtreeWaits,
  type LaunchData,
  type LaunchReport,
} from '@/features/chat/feed/to-feed';
import { agentDescription } from '@/i18n/builtin-name';
import { formatDuration, formatListTime } from '@/i18n/formats';
import type { Announcement } from '@/lib/live/announcer-store';
import { useShellServices } from '@/lib/shell/shell-services';
import { agentPath } from '@/lib/shell-route';

const NO_CHILDREN: readonly AgentNode[] = [];

/**
 * A launch call of the step as the block reads it (KD-3, KD-4, KD-5): its agents in launch order, their reports and
 * its arguments.
 */
export type LaunchCall = LaunchData & {
  callId: string;
  toolName: string;
  args: unknown;
};

/** A string argument of the call; undefined when it has none. */
function argOf(args: unknown, key: string): string | undefined {
  if (typeof args !== 'object' || args === null) return undefined;
  const value: unknown = Reflect.get(args, key);
  return typeof value === 'string' && value !== '' ? value : undefined;
}

/**
 * The name a call gives an agent not created yet (DC-3): the task's description, else the deep agent's name, else the
 * subagent's name — never a record name while a description is there.
 */
const pendingNameOf = (args: unknown, toolName: string): string =>
  argOf(args, 'description') ??
  argOf(args, 'deepAgent') ??
  argOf(args, 'subagentType') ??
  toolName;

/** The delegation's status (UXRD TL-06): waiting while one waits, working while one works, failed when none is done. */
function delegationStatus(nodes: readonly AgentNode[]): AgentStatusView {
  if (nodes.some(subtreeWaits)) return 'awaiting_confirmation';
  if (nodes.some((node) => isActive(node.status))) return 'working';
  return nodes.some((node) => node.status === 'completed')
    ? 'completed'
    : 'failed';
}

/** A list item, whether its agents still work, and what MC-7 says when its block ends. */
type BlockItem = {
  item: SubagentItem;
  active: boolean;
  ended: Announcement | null;
};

/**
 * MC-7: the block says the end of its work once, politely, when its last agent ends while the block is on screen — the
 * phrase of each item in turn. A block that is already over when it mounts says nothing.
 */
function useAnnounceEnd(
  ended: boolean,
  announcements: readonly Announcement[],
) {
  const { announcer } = useShellServices();
  const wasEnded = useRef(ended);
  const announce = useEffectEvent(() => {
    for (const { key, values } of announcements)
      announcer.getState().announce(key, values);
  });
  useEffect(() => {
    if (ended && !wasEnded.current) announce();
    wasEnded.current = ended;
  }, [ended]);
}

/**
 * The subagent block of one step (agent-run-card.md; KD-3, TL-04 – TL-06): one item per agent the step's launch calls
 * started, in launch order, found by `agentIds` in the tree of its feed at any depth; a call with several agents is
 * one list delegation item; a call whose agents are not in the tree yet is one spinning item named from its arguments
 * (DC-3). A completed agent whose report its call carries is a report handoff item in its place (KD-9). Under the list,
 * the documents the agents' reports named (`children`).
 */
export function SubagentBlock({
  calls,
  children,
}: {
  calls: readonly LaunchCall[];
  children: ReactNode;
}) {
  const t = useTranslations('agents');
  const tFormats = useTranslations('formats');
  const format = useFormatter();
  const locale = useLocale();
  const tree = useFeedSelector(
    (state) => state.view?.children ?? NO_CHILDREN,
    NO_CHILDREN,
  );
  // MC-9: a conversation's agents report to «Chat», an agent's subagents to the page's agent.
  const pageAgent = useFeedSelector(
    (state) =>
      state.view?.kind === 'agent'
        ? agentDescription(state.view.agent, locale)
        : null,
    null,
  );
  const to = pageAgent ?? t('report.to');

  const items = useMemo((): BlockItem[] => {
    /** The handoff of a completed agent's report (KD-9, MC-9). */
    const handoffOf = (
      key: string,
      node: AgentNode,
      report: LaunchReport,
    ): SubagentItem => {
      const meta = [
        tFormats('callCount', { count: report.toolCalls }),
        formatDuration(tFormats, report.durationMs),
        formatListTime(format, report.createdAt),
      ].join(' · ');
      const name = agentDescription(node, locale);
      return {
        kind: 'handoff',
        key,
        handoff: {
          href: agentPath(node.agentId),
          agentId: node.agentId,
          from: name,
          to,
          report:
            report.text === null ? (
              t('report.empty')
            ) : (
              <DocumentMarkdown text={report.text} />
            ),
          meta,
          toggleLabel: t('report.toggle', { name }),
          openLabel: t('report.openChat'),
          openAriaLabel: t('report.openChatLabel', { name }),
          description: t('report.handoffDescription', {
            status: t('status.completed'),
            to,
            work: meta,
          }),
        },
      };
    };

    return calls.flatMap(
      ({ callId, toolName, args, agentIds, reports }): BlockItem[] => {
        const nodes = launchNodesOf(tree, agentIds).filter(
          (node) => node !== null,
        );
        const count = agentIds.length;
        if (nodes.length < count) {
          const name = pendingNameOf(args, toolName);
          return [
            {
              item: {
                kind: 'pending',
                key: callId,
                status: 'working',
                name:
                  count > 1
                    ? t('run.delegation', {
                        subagent: argOf(args, 'subagentType') ?? name,
                        count,
                      })
                    : name,
              },
              active: true,
              ended: null,
            },
          ];
        }
        if (count > 1) {
          const [first] = nodes;
          const subagent = first?.origin?.subagent ?? first?.name ?? '';
          const done = nodes.filter(
            (node) => node.status === 'completed',
          ).length;
          const failed = nodes.filter(
            (node) => node.status === 'failed',
          ).length;
          const active = nodes.some((node) => isActive(node.status));
          return [
            {
              item: {
                kind: 'delegation',
                key: callId,
                status: delegationStatus(nodes),
                name: t('run.delegation', { subagent, count }),
                count: (
                  <>
                    {t('run.delegationDone', { done, count })}
                    {failed > 0 && (
                      <>
                        <span aria-hidden>·</span>
                        <span className="text-destructive inline-flex items-center gap-1">
                          <CircleXIcon aria-hidden className="size-3.5" />
                          {t('run.delegationFailed', { count: failed })}
                        </span>
                      </>
                    )}
                  </>
                ),
                done,
                total: count,
                ended: !active,
                barLabel: t('run.delegationBar', { subagent, count, done }),
              },
              active,
              ended: {
                key: 'announce.delegationEnded',
                values: { done, failed },
              },
            },
          ];
        }
        return nodes.map((node): BlockItem => {
          const key = `${callId}:${node.agentId}`;
          const name = agentDescription(node, locale);
          const report = reports.find(
            ({ agentId }) => agentId === node.agentId,
          );
          return {
            item:
              node.status === 'completed' && report !== undefined
                ? handoffOf(key, node, report)
                : {
                    kind: 'agent',
                    key,
                    status: subtreeWaits(node)
                      ? 'awaiting_confirmation'
                      : agentStatusView(node),
                    name,
                    href: agentPath(node.agentId),
                    aside: {
                      kind: 'model',
                      agentId: node.agentId,
                      model: node.model,
                    },
                  },
            active: isActive(node.status),
            ended: {
              key: 'announce.agentEnded',
              values: {
                name,
                status: { message: `agents.status.${node.status}` },
              },
            },
          };
        });
      },
    );
  }, [calls, tree, t, tFormats, format, locale, to]);

  const ended = items.every(({ active }) => !active);
  useAnnounceEnd(
    ended,
    items.flatMap(({ ended: announcement }) => announcement ?? []),
  );
  const agents = calls.reduce((sum, call) => sum + call.agentIds.length, 0);

  return (
    <div
      data-slot="subagent-block"
      className="flex w-full min-w-0 flex-col gap-2"
    >
      <SubagentList
        aria-label={t('run.parallel', { count: agents })}
        items={items.map(({ item }) => item)}
      />
      {children}
    </div>
  );
}
