'use client';
import type { ConversationState } from '@overture-os/contracts';
import { CircleDashedIcon, CircleXIcon, type LucideIcon } from 'lucide-react';
import { FadeSlot } from './status-glyph';
import { WAITING_GLYPH } from './tool-outcome';
import { Tooltip, TooltipContent, TooltipTrigger } from './tooltip';
import { cn } from './utils';

const ICON_HINT_DELAY_MS = 500;
const toneTransition = 'transition-colors duration-(--duration-fast)';

/**
 * Conversation states of the thread list (agent-status.md); "New answer" is an 8 px dot, not an
 * icon. Nothing here spins: the list stays open for hours.
 */
const CONVERSATION_STATE_LOOK: Record<
  Exclude<ConversationState, 'new_answer'>,
  { Icon: LucideIcon; tone: string }
> = {
  working: { Icon: CircleDashedIcon, tone: 'text-info' },
  waiting_for_you: WAITING_GLYPH,
  failed: { Icon: CircleXIcon, tone: 'text-destructive' },
};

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
