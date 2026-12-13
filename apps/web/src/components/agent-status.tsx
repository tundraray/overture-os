'use client';

import { useState, type ReactNode } from 'react';
import type {
  AgentStatus as AgentStatusValue,
  AgentWaitReason,
  ConversationState,
  DelegationStatus,
  SessionTaskStatus,
  TrainingStatus,
} from '@overture-os/contracts';
import { useFormatter, useTranslations } from 'next-intl';
import {
  CircleCheckIcon,
  CircleIcon,
  CircleDashedIcon,
  CirclePauseIcon,
  CircleStopIcon,
  CircleXIcon,
  HandIcon,
  HourglassIcon,
  LoaderCircleIcon,
  type LucideIcon,
} from 'lucide-react';
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip';
import { formatListTime } from '@/i18n/formats';
import { cn } from '@/lib/utils';

/** One turn of a working icon (foundations, Motion: one turn per second). */
const SPIN_PERIOD_MS = 1000;
/** Hover time before the icon variant shows its label (agent-status.md, States). */
const ICON_HINT_DELAY_MS = 500;

type StatusLook = { Icon: LucideIcon; tone: string };

/**
 * What the status component shows for an agent: one of the six statuses, or «Queued» — a working agent waiting for a
 * place under the running-agents limit (turn-context KD-5). Not a seventh status: the contract's enum stays as is.
 */
export type AgentStatusView = AgentStatusValue | 'queued';

/** The one way to «Queued» (turn-context Invariant 3): `working` with `agent_limit`; every other pair shows its status. */
export function agentStatusView(agent: {
  status: AgentStatusValue;
  waitReason: AgentWaitReason | null;
}): AgentStatusView {
  return agent.status === 'working' && agent.waitReason === 'agent_limit'
    ? 'queued'
    : agent.status;
}

/** Icons and colour roles (agent-status.md, States); the labels are `agents.status.{status}` (MC-3, turn-context MC-8). */
const STATUS_LOOK: Record<AgentStatusView, StatusLook> = {
  working: { Icon: LoaderCircleIcon, tone: 'text-info' },
  awaiting_confirmation: { Icon: HandIcon, tone: 'text-approval' },
  interrupted: { Icon: CirclePauseIcon, tone: 'text-muted-foreground' },
  completed: { Icon: CircleCheckIcon, tone: 'text-success' },
  failed: { Icon: CircleXIcon, tone: 'text-destructive' },
  stopped: { Icon: CircleStopIcon, tone: 'text-muted-foreground' },
  // Still: a queued agent does not work while it waits for a place.
  queued: { Icon: HourglassIcon, tone: 'text-muted-foreground' },
};

/** Task statuses take the agent statuses' icons and colours (agent-status.md); MC-11 labels — `agents.taskStatus.{status}`. */
const TASK_STATUS_LOOK: Record<SessionTaskStatus, StatusLook> = {
  pending: { Icon: CircleIcon, tone: 'text-muted-foreground' },
  in_progress: STATUS_LOOK.working,
  completed: STATUS_LOOK.completed,
};

/** Delegation statuses (agent-status.md); MC-11 labels — `agents.delegationStatus.{status}`. */
const DELEGATION_STATUS_LOOK: Record<DelegationStatus, StatusLook> = {
  running: STATUS_LOOK.working,
  completed: STATUS_LOOK.completed,
  failed: STATUS_LOOK.failed,
  cancelled: STATUS_LOOK.stopped,
};

/** Training statuses (agent-status.md); MC-11 labels — `agents.trainingStatus.*`. */
const TRAINING_STATUS_LOOK: Record<TrainingStatus, StatusLook> = {
  running: STATUS_LOOK.working,
  done: STATUS_LOOK.completed,
  stopped: STATUS_LOOK.stopped,
  failed: STATUS_LOOK.failed,
};

/**
 * Conversation states of the thread list (agent-status.md); "New answer" is an 8 px dot, not an
 * icon. Nothing here spins: the list stays open for hours.
 */
const CONVERSATION_STATE_LOOK: Record<
  Exclude<ConversationState, 'new_answer'>,
  StatusLook
> = {
  working: { Icon: CircleDashedIcon, tone: 'text-info' },
  waiting_for_you: STATUS_LOOK.awaiting_confirmation,
  failed: STATUS_LOOK.failed,
};

/** The icon and colour role of a status, for blocks that show the same state (a running or waiting tool call). */
export function agentStatusGlyph(status: AgentStatusValue): StatusLook {
  return STATUS_LOOK[status];
}

/**
 * Starts every spinner at the phase the page clock is in, so all working icons on screen turn together
 * whenever each of them mounted. A ref callback, not a style prop: the server has another clock.
 */
function alignSpinPhase(element: SVGSVGElement | null): void {
  if (element === null) return;
  element.style.animationDelay = `-${Math.round(performance.now() % SPIN_PERIOD_MS)}ms`;
}

/**
 * The status icon in its fixed 16 px slot. Spinning icons share one phase; under reduced motion a static
 * `CircleDashed` replaces the spin. Exported for the tool-call block, which spins the same way.
 */
export function StatusGlyph({
  Icon,
  spinning,
}: {
  Icon: LucideIcon;
  spinning: boolean;
}) {
  if (!spinning) return <Icon aria-hidden className="size-3.5" />;
  return (
    <>
      <Icon
        aria-hidden
        ref={alignSpinPhase}
        className="size-3.5 animate-spin motion-reduce:hidden"
      />
      <CircleDashedIcon
        aria-hidden
        className="hidden size-3.5 motion-reduce:block"
      />
    </>
  );
}

/**
 * Cross-fades the slot content when the key changes after mount (150 ms, foundations: status change);
 * the first render does not fade, and reduced motion swaps at once.
 */
export function FadeSlot({
  swapKey,
  className,
  children,
}: {
  swapKey: string;
  className?: string;
  children: ReactNode;
}) {
  const [shown, setShown] = useState({ key: swapKey, changed: false });
  if (shown.key !== swapKey) setShown({ key: swapKey, changed: true });
  return (
    <span
      key={swapKey}
      className={cn(
        'inline-flex size-4 shrink-0 items-center justify-center',
        shown.changed && 'animate-in fade-in-0 duration-(--duration-fast)',
        className,
      )}
    >
      {children}
    </span>
  );
}

type AgentStatusBaseProps = { status: AgentStatusView; className?: string };

export type AgentStatusProps =
  | (AgentStatusBaseProps & { variant: 'label' })
  | (AgentStatusBaseProps & {
      variant: 'icon';
      /** Text the hint adds after the label below 480 px, where its row has no room for it (agent-run-card.md: the model). */
      narrowHint?: string;
    })
  | (AgentStatusBaseProps & {
      variant: 'event';
      /** The MC-14 event text, without the time. */
      text: string;
      /** ISO time of the event. */
      at: string;
      /** A failure code the text does not name (KD-6): shown as the line's hint. */
      hint?: string | null;
    });

/**
 * The agent status of agent-status.md: the label, icon and event-line variants (icon, event text and time);
 * only a long event text wraps.
 */
export function AgentStatus(props: AgentStatusProps) {
  const { status, className } = props;
  const format = useFormatter();
  const t = useTranslations('agents');
  const look = STATUS_LOOK[status];
  const label = t(`status.${status}`);

  if (props.variant !== 'event') {
    return (
      <StatusView
        variant={props.variant}
        look={look}
        label={label}
        narrowHint={props.variant === 'icon' ? props.narrowHint : undefined}
        status={status}
        spinning={status === 'working'}
        className={className}
      />
    );
  }

  return (
    <p
      data-slot="agent-status-event"
      data-status={status}
      title={props.hint ?? undefined}
      className={cn(
        'text-muted-foreground flex min-h-5 min-w-0 items-start gap-1 py-0.5 text-caption',
        className,
      )}
    >
      <ToneGlyph look={look} status={status} spinning={status === 'working'} />
      {/* The status text is never truncated: a long source wraps to a second line (foundations, text length). */}
      <span className="min-w-0 wrap-break-word">{props.text}</span>
      <span aria-hidden className="shrink-0">
        ·
      </span>
      <time dateTime={props.at} className="shrink-0 tabular-nums">
        {formatListTime(format, props.at)}
      </time>
    </p>
  );
}

/** A training's status in the label variant: "Stopped at the cap" and the failure's reason are in its label. */
export function TrainingStatusLabel({
  status,
  capped,
  reason,
}: {
  status: TrainingStatus;
  capped: boolean;
  reason: string | null;
}) {
  const t = useTranslations('agents.trainingStatus');
  const label =
    status === 'failed'
      ? reason === null
        ? t('failedNoReason')
        : t('failed', { reason })
      : status === 'stopped' && capped
        ? t('capped')
        : t(status);
  return (
    <StatusView
      variant="label"
      look={TRAINING_STATUS_LOOK[status]}
      label={label}
      status={status}
      spinning={status === 'running'}
    />
  );
}

/**
 * A task's status icon (agent-status.md): decorative, because the task row says its status in
 * words (run-task-list.md, Accessibility); the MC-11 words are `agents.taskStatus.{status}`. `ended` — the session
 * no longer runs: a task left "In progress" shows the still icon of work that ended (run-task-list.md, States).
 */
export function TaskStatusGlyph({
  status,
  ended = false,
}: {
  status: SessionTaskStatus;
  ended?: boolean;
}) {
  const unfinished = ended && status === 'in_progress';
  return (
    <ToneGlyph
      look={unfinished ? STATUS_LOOK.stopped : TASK_STATUS_LOOK[status]}
      status={unfinished ? 'stopped' : status}
      spinning={!unfinished && status === 'in_progress'}
    />
  );
}

/**
 * A delegation's status icon (agent-status.md), decorative like the task's. A running
 * delegation whose subagent waits for a decision shows the agent's "Waiting for you" instead.
 */
export function DelegationStatusGlyph({
  status,
  awaiting,
}: {
  status: DelegationStatus;
  awaiting: boolean;
}) {
  if (awaiting)
    return (
      <ToneGlyph
        look={STATUS_LOOK.awaiting_confirmation}
        status="awaiting_confirmation"
        spinning={false}
      />
    );
  return (
    <ToneGlyph
      look={DELEGATION_STATUS_LOOK[status]}
      status={status}
      spinning={status === 'running'}
    />
  );
}

/**
 * A conversation's state in the thread list row (agent-status.md): static, in the 16 px slot,
 * decorative — the row's link says the state in hidden text — with `label` as the delayed hover hint. A change
 * cross-fades in 150 ms; reduced motion swaps at once.
 */
export function ConversationStateGlyph({
  state,
  label,
}: {
  state: ConversationState;
  /** The MC-10 label of the state. */
  label: string;
}) {
  const look = state === 'new_answer' ? null : CONVERSATION_STATE_LOOK[state];
  return (
    <Tooltip>
      <TooltipTrigger
        delay={ICON_HINT_DELAY_MS}
        render={
          <span
            aria-hidden
            data-conversation-state={state}
            className="inline-flex h-5 shrink-0 items-center"
          />
        }
      >
        <FadeSlot
          swapKey={state}
          className={cn(look?.tone ?? 'text-foreground', toneTransition)}
        >
          {look === null ? (
            <span className="size-2 rounded-full bg-current" />
          ) : (
            <look.Icon aria-hidden className="size-3.5" />
          )}
        </FadeSlot>
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  );
}

/**
 * A conversation's state as an icon with its label beside it in the state's colour (agent-status.md):
 * a tracker task's row and its conversations (task-tracker TT-03, TT-08). Decorative — the row says the
 * state in its own name.
 */
export function ConversationStateLabel({
  state,
  label,
}: {
  state: ConversationState;
  label: string;
}) {
  const look = state === 'new_answer' ? null : CONVERSATION_STATE_LOOK[state];
  return (
    <span
      aria-hidden
      className={cn(
        'inline-flex min-w-0 items-center gap-1 text-caption',
        look?.tone ?? 'text-foreground',
        toneTransition,
      )}
    >
      <FadeSlot swapKey={state}>
        {look === null ? (
          <span className="size-2 rounded-full bg-current" />
        ) : (
          <look.Icon aria-hidden className="size-3.5" />
        )}
      </FadeSlot>
      <span className="truncate">{label}</span>
    </span>
  );
}

const toneTransition = 'transition-colors duration-(--duration-fast)';

function ToneGlyph({
  look,
  status,
  spinning,
}: {
  look: StatusLook;
  status: string;
  spinning: boolean;
}) {
  return (
    <FadeSlot swapKey={status} className={cn(look.tone, toneTransition)}>
      <StatusGlyph Icon={look.Icon} spinning={spinning} />
    </FadeSlot>
  );
}

type StatusViewProps = {
  variant: 'label' | 'icon';
  look: StatusLook;
  label: string;
  narrowHint?: string;
  status: string;
  spinning: boolean;
  className?: string;
};

/**
 * the label variant (icon and label) and the icon variant (icon only, label as the accessible name and a delayed hint). A status
 * change never changes the height, so it never moves its neighbours.
 */
function StatusView({
  variant,
  look,
  label,
  narrowHint,
  status,
  spinning,
  className,
}: StatusViewProps) {
  const glyph = <ToneGlyph look={look} status={status} spinning={spinning} />;

  if (variant === 'icon') {
    return (
      <Tooltip>
        <TooltipTrigger
          delay={ICON_HINT_DELAY_MS}
          render={
            <span
              role="img"
              aria-label={label}
              data-slot="agent-status"
              data-status={status}
              className={cn('inline-flex h-5 items-center', className)}
            />
          }
        >
          {glyph}
        </TooltipTrigger>
        <TooltipContent>
          {label}
          {narrowHint !== undefined && (
            <span className="min-[30rem]:hidden"> · {narrowHint}</span>
          )}
        </TooltipContent>
      </Tooltip>
    );
  }

  return (
    <span
      data-slot="agent-status"
      data-status={status}
      className={cn(
        'inline-flex h-5 items-center gap-1 text-caption whitespace-nowrap',
        className,
      )}
    >
      {glyph}
      <span className={cn(look.tone, toneTransition)}>{label}</span>
    </span>
  );
}
