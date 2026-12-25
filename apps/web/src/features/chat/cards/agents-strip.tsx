'use client';

import { useEffect, useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { LoaderCircleIcon, SquareIcon } from 'lucide-react';
import { toast } from 'sonner';
import {
  AgentStatus,
  agentStatusGlyph,
  agentStatusView,
  StatusGlyph,
} from '@/components/agent-status';
import { focusFeedCard } from '@/features/chat/cards/queue-tray';
import { prefersReducedMotion } from '@/lib/motion';
import { Button } from '@/components/ui/button';
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from '@/components/ui/tooltip';
import { useSecondsSince } from '@/hooks/use-seconds-since';
import { agentDescription } from '@/i18n/builtin-name';
import { formatRunMinutes } from '@/i18n/formats';
import { focusShellTarget } from '@/lib/focus';
import { useComposerFocusTarget } from '@/lib/shell/beside-tab';
import { cn } from '@/lib/utils';
import { useFeed } from '@/features/chat/feed/feed-context';
import type { RunningScript, StripAgent } from '@/features/chat/feed/to-feed';

/** message-queue.md, "Conversation agents": an item that ended dissolves in 150 ms. */
const LEAVE_MS = 150;

type Shown<T> = { item: T; leaving: boolean };

/** The strip's items of one kind: the current ones, then those that just ended, kept for their dissolve. */
function useWithLeaving<T>(
  items: readonly T[],
  idOf: (item: T) => string,
): Shown<T>[] {
  const [tracked, setTracked] = useState<{
    items: readonly T[];
    leaving: readonly T[];
  }>({ items, leaving: [] });

  let current = tracked;
  if (tracked.items !== items) {
    const ids = new Set(items.map(idOf));
    const gone = (item: T) => !ids.has(idOf(item));
    current = {
      items,
      leaving: prefersReducedMotion()
        ? []
        : [...tracked.leaving.filter(gone), ...tracked.items.filter(gone)],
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
    ...items.map((item) => ({ item, leaving: false })),
    ...current.leaving.map((item) => ({ item, leaving: true })),
  ];
}

const ITEM_CLASS =
  'relative shrink-0 transition-opacity duration-(--duration-fast) data-leaving:opacity-0';

export type AgentsStripProps = {
  /** `stripAgents` of the feed. */
  agents: readonly StripAgent[];
  /** `stripScripts` of the feed. */
  scripts: readonly RunningScript[];
  /** A waiting agent's button: opens its card in the waiting stack and focuses the card's head. */
  onOpenDecision: (decisionId: string) => void;
};

/**
 * The strip "Conversation agents" above the queue tray (message-queue.md, improvements UXRD IM-11, MC-12): the agents of the
 * conversation that work or wait, then the background scripts of the feed's agent. A waiting agent's button opens its
 * card in the waiting stack; a working agent's scrolls the feed to its run row and moves focus onto it; a script's
 * stops it. With neither it renders nothing.
 */
export function AgentsStrip({
  agents,
  scripts,
  onOpenDecision,
}: AgentsStripProps) {
  const t = useTranslations('chat.agentsStrip');
  const shownAgents = useWithLeaving(agents, (agent) => agent.agentId);
  const shownScripts = useWithLeaving(scripts, (script) => script.id);
  const count = shownAgents.length + shownScripts.length;
  if (count === 0) return null;
  const holds =
    shownScripts.length === 0
      ? 'agents'
      : shownAgents.length === 0
        ? 'scripts'
        : 'both';

  return (
    <section
      aria-label={t(`region.${holds}`)}
      data-slot="agents-strip"
      className="bg-muted flex w-full min-w-0 shrink-0 items-center gap-2 rounded-lg border px-3 py-1"
    >
      <p className="text-muted-foreground shrink-0 text-caption font-medium tabular-nums">
        {t(`heading.${holds}`, { count })}
      </p>
      {/* Items that do not fit scroll sideways inside the strip (UXRD Responsive, the IM-11 strip). */}
      <ul className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto">
        {shownAgents.map(({ item, leaving }) => (
          <li
            key={item.agentId}
            data-leaving={leaving ? '' : undefined}
            inert={leaving}
            className={ITEM_CLASS}
          >
            <AgentButton agent={item} onOpenDecision={onOpenDecision} />
          </li>
        ))}
        {shownScripts.map(({ item, leaving }) => (
          <li
            key={item.id}
            data-leaving={leaving ? '' : undefined}
            inert={leaving}
            // Never wider than the strip: the name shortens, so the button is in sight without scrolling.
            className={cn(
              ITEM_CLASS,
              'flex max-w-full items-center gap-2 ps-2',
            )}
          >
            <ScriptItem script={item} />
          </li>
        ))}
      </ul>
    </section>
  );
}

function AgentButton({
  agent,
  onOpenDecision,
}: { agent: StripAgent } & Pick<AgentsStripProps, 'onOpenDecision'>) {
  const t = useTranslations('chat.agentsStrip');
  const tAgents = useTranslations('agents');
  const name = agentDescription(agent, useLocale());
  const status = agentStatusView(agent);
  return (
    <Button
      variant="ghost"
      size="sm"
      aria-label={t('agent', { name, status: tAgents(`status.${status}`) })}
      onClick={() =>
        agent.decisionId === null
          ? focusFeedCard(agent.agentId)
          : onOpenDecision(agent.decisionId)
      }
      className="focus-inset gap-2"
    >
      <span className="text-foreground text-ui">{name}</span>
      <AgentStatus variant="label" status={status} />
    </Button>
  );
}

/** The strip's button after `button`, else the one before it; null when it stands alone. */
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
  const t = useTranslations('chat.agentsStrip');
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
    // Taken before the request: after it the script's own button is gone from the strip.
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
      <span aria-hidden className="flex min-w-0 items-center gap-2">
        <span className={cn('shrink-0', tone)}>
          <StatusGlyph Icon={Icon} spinning />
        </span>
        <span
          title={name}
          className={cn(
            'text-foreground max-w-60 truncate text-ui max-md:max-w-30',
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
