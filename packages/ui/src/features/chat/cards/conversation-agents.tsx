'use client';

import { LoaderCircleIcon, SquareIcon } from 'lucide-react';
import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { useTranslations } from 'use-intl';

import type { RunningScript } from '@overture-os/client';
import type { AgentNode } from '@overture-os/contracts';

import { agentStatusGlyph } from '../../../agent-status';
import { AgentTreeSection } from '../../../agent-tree';
import { useLogger } from '../../../app-platform';
import { Button } from '../../../button';
import { focusShellTarget } from '../../../focus';
import { formatRunMinutes } from '../../../formats';
import { useComposerFocusTarget } from '../../../lib/shell/beside-tab';
import { prefersReducedMotion } from '../../../motion';
import { StatusGlyph } from '../../../status-glyph';
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from '../../../tooltip';
import { useSecondsSince } from '../../../use-seconds-since';
import { cn } from '../../../utils';
import { useFeed, useOpenAgent } from '../feed/feed-context';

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
  const openAgent = useOpenAgent();
  const shownScripts = useWithLeaving(scripts);
  return (
    <AgentTreeSection
      agents={agents}
      openAgent={openAgent}
      scriptCount={shownScripts.length}
    >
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
    </AgentTreeSection>
  );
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
  const logger = useLogger();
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
    if (neighbour?.isConnected && neighbour.closest('[inert]') === null) {
      neighbour.focus();
    } else {
      focusShellTarget(field, logger);
    }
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
