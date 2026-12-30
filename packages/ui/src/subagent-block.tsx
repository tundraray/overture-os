'use client';

import { BotIcon, CircleXIcon } from 'lucide-react';
import {
  useEffect,
  useEffectEvent,
  useMemo,
  useRef,
  type ReactNode,
} from 'react';
import { useFormatter, useLocale, useTranslations } from 'use-intl';

import {
  cliExecutorOfModel,
  isActive,
  launchNodesOf,
  type LaunchData,
  type LaunchReport,
} from '@overture-os/client';
import {
  LanguageSchema,
  type AgentNode,
  type AgentStatus,
} from '@overture-os/contracts';

import { type AgentStatusView } from './agent-status';
import { shownStatus, subtreeWaits } from './agent-tree';
import { agentDescription } from './builtin-name';
import { CLI_ICON } from './composer-records';
import { formatDuration, formatListTime } from './formats';
import { SubagentList, type SubagentItem } from './subagent-list';
import type { OpenAgent } from './subagent-row';

type SubagentAnnouncement =
  | {
      key: 'announce.delegationEnded';
      values: { done: number; failed: number };
    }
  | {
      key: 'announce.agentEnded';
      values: {
        name: string;
        status: { message: `agents.status.${AgentStatus}` };
      };
    };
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
  ended: SubagentAnnouncement | null;
};

export function LaunchBlock({
  calls,
  tree,
  feedAgent,
  openAgent,
  renderMarkdown,
  onAnnounce,
  children,
}: {
  calls: readonly LaunchCall[];
  tree: readonly AgentNode[];
  feedAgent: string | null;
  openAgent: OpenAgent;
  renderMarkdown: (text: string) => ReactNode;
  onAnnounce?: (notice: SubagentAnnouncement) => void;
  children?: ReactNode;
}) {
  const t = useTranslations('agents'),
    tFormats = useTranslations('formats');
  const format = useFormatter(),
    locale = LanguageSchema.parse(useLocale());
  const to = feedAgent ?? t('report.to');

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
          agentId: node.agentId,
          Icon: cliExecutorOfModel(node.model) === null ? BotIcon : CLI_ICON,
          from: name,
          to,
          report:
            report.text === null
              ? t('report.empty')
              : renderMarkdown(report.text),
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
                    status: shownStatus(node),
                    name,
                    agentId: node.agentId,
                    aside: { kind: 'model', model: node.model },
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
  }, [calls, tree, t, tFormats, format, locale, to, renderMarkdown]);

  const ended = items.every(({ active }) => !active);
  const wasEnded = useRef(ended);
  const announce = useEffectEvent(() => {
    for (const { ended } of items) if (ended) onAnnounce?.(ended);
  });
  useEffect(() => {
    if (ended && !wasEnded.current) announce();
    wasEnded.current = ended;
  }, [ended]);
  const agents = calls.reduce((sum, call) => sum + call.agentIds.length, 0);

  return (
    <div
      data-slot="subagent-block"
      className="flex w-full min-w-0 flex-col gap-2"
    >
      <SubagentList
        aria-label={t('run.parallel', { count: agents })}
        items={items.map(({ item }) => item)}
        onOpen={openAgent}
      />
      {children}
    </div>
  );
}
