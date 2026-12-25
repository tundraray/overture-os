'use client';

import { useEffect, useId, useState } from 'react';
import { useTranslations } from 'next-intl';
import { ChevronDownIcon, LoaderCircleIcon, SquareIcon } from 'lucide-react';
import { toast } from 'sonner';
import type { AgentNode } from '@overture-os/contracts';
import { agentStatusGlyph, StatusGlyph } from '@/components/agent-status';
import {
  AGENT_ICON,
  AgentRow,
  shownStatus,
} from '@/features/chat/cards/agent-row';
import { prefersReducedMotion } from '@/lib/motion';
import { Button } from '@/components/ui/button';
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from '@/components/ui/tooltip';
import { useSecondsSince } from '@/hooks/use-seconds-since';
import { formatRunMinutes } from '@/i18n/formats';
import { focusShellTarget } from '@/lib/focus';
import { useComposerFocusTarget } from '@/lib/shell/beside-tab';
import { cn } from '@/lib/utils';
import { useFeed } from '@/features/chat/feed/feed-context';
import type { RunningScript } from '@/features/chat/feed/to-feed';

/** A script that ended dissolves in 150 ms. */
const LEAVE_MS = 150;

type ShownScript = { script: RunningScript; leaving: boolean };

/** The running scripts, then those that just ended, kept for their dissolve. */
function useWithLeaving(scripts: readonly RunningScript[]): ShownScript[] {
  const [tracked, setTracked] = useState<{
    scripts: readonly RunningScript[];
    leaving: readonly RunningScript[];
  }>({ scripts, leaving: [] });

  let current = tracked;
  if (tracked.scripts !== scripts) {
    const ids = new Set(scripts.map(({ id }) => id));
    const gone = ({ id }: RunningScript) => !ids.has(id);
    current = {
      scripts,
      leaving: prefersReducedMotion()
        ? []
        : [...tracked.leaving.filter(gone), ...tracked.scripts.filter(gone)],
    };
    setTracked(current);
  }

  useEffect(() => {
    if (tracked.leaving.length === 0) return;
    const timer = setTimeout(
      () => setTracked((state) => ({ ...state, leaving: [] })),
      LEAVE_MS,
    );
    return () => clearTimeout(timer);
  }, [tracked.leaving]);

  return [
    ...scripts.map((script) => ({ script, leaving: false })),
    ...current.leaving.map((script) => ({ script, leaving: true })),
  ];
}

const withNested = (nodes: readonly AgentNode[]): AgentNode[] =>
  nodes.flatMap((node) => [node, ...withNested(node.children)]);

export type ConversationAgentsProps = {
  /** `orderAgents` of the feed's agents. */
  agents: readonly AgentNode[];
  /** `runningScripts` of the feed. */
  scripts: readonly RunningScript[];
};

/**
 * The tree above the queue tray: every agent started from the feed's conversation or agent, the nested under their
 * parents, then its running background scripts. Collapsed until opened: the heading says how many there are and how
 * many wait and work. An agent opens its chat, a script stops by its button. With neither it renders nothing.
 */
export function ConversationAgents({
  agents,
  scripts,
}: ConversationAgentsProps) {
  const t = useTranslations('chat.conversationAgents');
  const [open, setOpen] = useState(false);
  const listId = useId();
  const shownScripts = useWithLeaving(scripts);
  const all = withNested(agents);
  if (all.length === 0 && shownScripts.length === 0) return null;

  const holds =
    shownScripts.length === 0
      ? 'agents'
      : all.length === 0
        ? 'scripts'
        : 'both';
  const statuses = all.map(shownStatus);
  const summary = (
    [
      [
        'waiting',
        statuses.filter((status) => status === 'awaiting_confirmation').length,
      ],
      ['working', statuses.filter((status) => status === 'working').length],
      // Without agents the heading itself counts the scripts.
      ['scripts', holds === 'both' ? shownScripts.length : 0],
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
            ? t('heading.scripts', { count: shownScripts.length })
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
          <AgentItems nodes={agents} />
          {shownScripts.map(({ script, leaving }) => (
            <li
              key={script.id}
              data-leaving={leaving ? '' : undefined}
              inert={leaving}
              className="flex min-w-0 items-center gap-2 transition-opacity duration-(--duration-fast) data-leaving:opacity-0"
            >
              <ScriptItem script={script} />
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** The agents of one level, each with its own agents as an indented list under it. */
function AgentItems({ nodes }: { nodes: readonly AgentNode[] }) {
  return nodes.map((node) => (
    <li key={node.agentId}>
      <AgentRow node={node} />
      {node.children.length > 0 && (
        <ul className="ps-4">
          <AgentItems nodes={node.children} />
        </ul>
      )}
    </li>
  ));
}

/** The list's button after `button`, else the one before it; null when it stands alone. */
function neighbourOf(button: HTMLElement): HTMLElement | null {
  const buttons = [
    ...(button
      .closest('ul')
      ?.querySelectorAll<HTMLElement>('li:not([inert]) button') ?? []),
  ];
  const at = buttons.indexOf(button);
  return buttons[at + 1] ?? buttons[at - 1] ?? null;
}

/** A background script: its name, its running time and "Stop". */
function ScriptItem({ script }: { script: RunningScript }) {
  const t = useTranslations('chat.conversationAgents');
  const tFormats = useTranslations('formats');
  const feed = useFeed();
  const field = useComposerFocusTarget();
  const [stopping, setStopping] = useState(false);
  const seconds = useSecondsSince(Date.parse(script.startedAt));
  const time = formatRunMinutes(tFormats, seconds);
  const name = script.title;
  const { Icon, tone } = agentStatusGlyph('working');

  const stop = async (button: HTMLElement) => {
    if (feed === null) return;
    // Taken before the request: after it the script's own button is gone from the list.
    const neighbour = neighbourOf(button);
    setStopping(true);
    try {
      await feed.stopScript(script.id);
    } catch {
      // Logged by the store's command wrapper.
      setStopping(false);
      toast.error(t('stopFailed'));
      return;
    }
    setStopping(false);
    // The user may have moved the focus while the request was on its way.
    const active = document.activeElement;
    if (active !== button && active !== document.body) return;
    // The neighbour may have ended while the request was on its way.
    if (neighbour?.isConnected && neighbour.closest('[inert]') === null)
      neighbour.focus();
    else focusShellTarget(field);
  };

  return (
    <>
      <span className="sr-only">{t('script', { name, time })}</span>
      <span aria-hidden className="flex min-w-0 flex-1 items-center gap-2">
        <span className={cn('shrink-0', tone)}>
          <StatusGlyph Icon={Icon} spinning />
        </span>
        <span
          title={name}
          className={cn(
            'text-foreground min-w-0 flex-1 truncate text-ui',
            script.script !== null && 'font-mono',
          )}
        >
          {name}
        </span>
        <span className="text-muted-foreground shrink-0 text-caption whitespace-nowrap tabular-nums">
          {time}
        </span>
      </span>
      <TooltipProvider>
        <Tooltip>
          <TooltipTrigger
            render={
              <Button
                variant="ghost"
                size="sm"
                aria-label={t('stopScript', { name })}
                disabled={stopping}
                focusableWhenDisabled
                onClick={(event) => void stop(event.currentTarget)}
                className="focus-inset aria-disabled:opacity-50 max-md:w-8 max-md:px-0 touch:w-10"
              />
            }
          >
            {stopping ? (
              <StatusGlyph Icon={LoaderCircleIcon} spinning />
            ) : (
              <SquareIcon aria-hidden className="size-3.5 md:hidden" />
            )}
            <span className="max-md:hidden">{t('stop')}</span>
          </TooltipTrigger>
          <TooltipContent side="top">
            {t('stopScript', { name })}
          </TooltipContent>
        </Tooltip>
      </TooltipProvider>
    </>
  );
}
