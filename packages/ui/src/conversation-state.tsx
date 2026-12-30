'use client';

import { CircleDashedIcon, CircleXIcon, type LucideIcon } from 'lucide-react';

import type { ConversationState } from '@overture-os/contracts';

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

/** The state's colour; the dot of a new answer has the text's. */
const toneOf = (state: ConversationState): string =>
  state === 'new_answer'
    ? 'text-foreground'
    : CONVERSATION_STATE_LOOK[state].tone;

/** The state's sign: an 8 px dot of a new answer, a 14 px icon of any other state. */
function StateSign({ state }: { state: ConversationState }) {
  if (state === 'new_answer')
    return <span className="size-2 rounded-full bg-current" />;
  const { Icon } = CONVERSATION_STATE_LOOK[state];
  return <Icon aria-hidden className="size-3.5" />;
}

/**
 * The assistant's state at the corner of its rail button (rail-button.md): the sign of the conversation's list row in
 * a ring of the frame tone. Decorative — the button's name says the state; it keeps its size under a finger.
 */
export function ConversationStateMark({ state }: { state: ConversationState }) {
  return (
    <span
      aria-hidden
      data-conversation-state={state}
      className={cn(
        'pointer-events-none absolute flex rounded-full bg-frame p-[1.5px] [&_svg]:size-3.5!',
        state === 'new_answer' ? '-top-0.5 -right-0.5' : '-top-1 -right-1',
      )}
    >
      <FadeSlot
        swapKey={state}
        className={cn(
          state === 'new_answer' ? 'size-2' : 'size-3.5',
          toneOf(state),
        )}
      >
        <StateSign state={state} />
      </FadeSlot>
    </span>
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
        <FadeSlot swapKey={state} className={cn(toneOf(state), toneTransition)}>
          <StateSign state={state} />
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
  return (
    <span
      aria-hidden
      className={cn(
        'inline-flex min-w-0 items-center gap-1 text-caption',
        toneOf(state),
        toneTransition,
      )}
    >
      <FadeSlot swapKey={state}>
        <StateSign state={state} />
      </FadeSlot>
      <span className="truncate">{label}</span>
    </span>
  );
}
