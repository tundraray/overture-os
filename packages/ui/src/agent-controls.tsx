'use client';
import { useId, type ReactNode, type RefObject } from 'react';
import { AgentStatus, agentStatusView } from './agent-status';
import {
  AppsErrorCodeSchema,
  type AgentPageView,
} from '@overture-os/contracts';
import type { ApiRequestError } from '@overture-os/client';
import { useTranslations } from 'use-intl';
import type {
  AgentStatus as AgentStatusValue,
  ConversationTraining,
} from '@overture-os/contracts';
import { Button } from './button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from './dropdown-menu';
import {
  CircleStopIcon,
  MoreHorizontalIcon,
  RotateCcwIcon,
  type LucideIcon,
} from 'lucide-react';
/**
 * MC-11 and KD-6: the one control of the header, by status (UXRD Screen 3, control by status); its
 * label is `agents.header.{name}` and its failure `agents.header.{name}Failed`.
 */
type Control = {
  name: 'stop' | 'restart';
  Icon: LucideIcon;
};

export const STOP: Control = { name: 'stop', Icon: CircleStopIcon };

export const RESTART: Control = { name: 'restart', Icon: RotateCcwIcon };

const CONTROL_BY_STATUS: Record<AgentStatusValue, Control> = {
  working: STOP,
  awaiting_confirmation: STOP,
  interrupted: STOP,
  completed: RESTART,
  failed: RESTART,
  stopped: RESTART,
};

/**
 * The control an agent's chat offers. Of a training tree only the trainer of a test run has one, and only "Stop": the
 * run is stopped whole, and the server refuses a restart inside a training.
 */
export function agentControlOf(
  status: AgentStatusValue,
  training: ConversationTraining,
): Control | null {
  const control = CONTROL_BY_STATUS[status];
  if (training === null) return control;
  const runsTest = training.testRun && training.isRoot;
  return runsTest && control === STOP ? STOP : null;
}

export function AgentControlButton({
  control,
  hint = null,
  onControl,
}: {
  control: Control | null;
  hint?: { text: string; blocked: boolean } | null;
  onControl: () => void;
}) {
  const hintId = useId();
  const tAgents = useTranslations('agents');
  if (control === null) return null;
  return (
    <>
      {hint !== null && (
        <span id={hintId} className="sr-only">
          {hint.text}
        </span>
      )}
      <Button
        variant="outline"
        size="sm"
        className="ml-auto hidden @md:inline-flex"
        onClick={onControl}
        disabled={hint?.blocked === true}
        title={hint?.text}
        aria-describedby={hint === null ? undefined : hintId}
      >
        <control.Icon aria-hidden />
        {tAgents(`header.${control.name}`)}
      </Button>
      <DropdownMenu>
        <DropdownMenuTrigger
          render={
            <Button
              variant="ghost"
              size="icon"
              className="ml-auto size-8 shrink-0 @md:hidden touch:size-11 [&_svg]:size-4.5"
              aria-label={tAgents('header.menu')}
              aria-haspopup="menu"
            />
          }
        >
          <MoreHorizontalIcon aria-hidden />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-auto min-w-45">
          <DropdownMenuItem
            onClick={onControl}
            disabled={hint?.blocked === true}
          >
            <control.Icon aria-hidden />
            <span className="flex min-w-0 flex-col">
              {tAgents(`header.${control.name}`)}
              {/* A touch screen has no tooltip: the menu shows the hint under the label. */}
              {hint !== null && (
                <span className="text-muted-foreground text-caption">
                  {hint.text}
                </span>
              )}
            </span>
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </>
  );
}

export function AgentHeader({
  agent,
  title,
  titleRef,
  children,
}: {
  agent: AgentPageView['agent'] | null;
  title: string;
  titleRef: RefObject<HTMLHeadingElement | null>;
  children: ReactNode;
}) {
  return (
    <div className="@container flex min-h-10 shrink-0 items-center gap-2 border-b">
      <h2
        ref={titleRef}
        tabIndex={-1}
        title={title}
        className="text-foreground min-w-0 shrink truncate text-ui font-medium outline-none"
      >
        {title}
      </h2>
      {agent !== null && (
        <>
          <AgentStatus
            variant="label"
            status={agentStatusView(agent)}
            className="shrink-0"
          />
          {children}
        </>
      )}
    </div>
  );
}

/** A restart racing a state change can be refused even after the control was shown. */
export function restartRefusalKey({
  code,
  reason,
}: Pick<ApiRequestError, 'code' | 'reason'>) {
  if (code === 'PARENT_FINISHED') return 'header.restartParentFinished';
  if (code === 'NOT_FINISHED') return 'header.restartNotFinished';
  if (code === AppsErrorCodeSchema.enum.PLUGIN_OFF)
    return 'header.restartPluginOff';
  if (
    code === AppsErrorCodeSchema.enum.ACTION_UNAVAILABLE &&
    reason === 'desktop_offline'
  )
    return 'header.restartDesktopOffline';
  return null;
}
