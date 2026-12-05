'use client';

import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from 'react';
import { useFormatter, useLocale } from 'next-intl';
import type { Confirmation, DecisionRequest } from '@overture-os/contracts';
import { CircleXIcon, LoaderCircleIcon, type LucideIcon } from 'lucide-react';
import { AgentStatus, FadeSlot, StatusGlyph } from '@/components/agent-status';
import { RecordLabel } from '@/features/library/record-label';
import { Button } from '@/components/ui/button';
import { builtinName } from '@/i18n/builtin-name';
import { formatListTime } from '@/i18n/formats';
import { recordPath } from '@/lib/shell-route';
import { cn } from '@/lib/utils';

/**
 * A decided card's final line. `failed` — an approved card whose save did not go through: its reason is the
 * platform's text, shown whole (the line wraps), with the icon alone in `--destructive`.
 */
export type Outcome = {
  kind: 'approved' | 'rejected' | 'cancelled' | 'failed';
  text: string;
  Icon: LucideIcon;
  tone: string;
  iconTone?: string;
};

/** Parts 1–2 while open, the outcome once decided: shared by every card (decision-card.md, Anatomy). */
export function CardHeader({
  outcome,
  createdAt,
}: {
  outcome: Outcome | null;
  createdAt: string;
}) {
  const format = useFormatter();
  if (outcome === null)
    return (
      <div className="flex h-5 min-w-0 items-center justify-between gap-3">
        <AgentStatus
          variant="label"
          status="awaiting_confirmation"
          className="shrink-0"
        />
        <time
          dateTime={createdAt}
          className="text-muted-foreground shrink-0 text-xs leading-4 tabular-nums"
        >
          {formatListTime(format, createdAt)}
        </time>
      </div>
    );
  return (
    <p
      className={cn(
        'flex min-w-0 gap-1 text-xs leading-4 font-medium tabular-nums',
        outcome.kind === 'failed' ? 'items-start' : 'h-5 items-center',
        outcome.tone,
      )}
    >
      <FadeSlot swapKey={outcome.kind} className={outcome.iconTone}>
        <outcome.Icon aria-hidden className="size-3.5" />
      </FadeSlot>
      <span
        className={cn(
          'min-w-0 animate-in fade-in-0 duration-(--duration-fast)',
          outcome.kind === 'failed'
            ? 'break-words whitespace-pre-wrap'
            : 'truncate',
        )}
      >
        {outcome.text}
      </span>
    </p>
  );
}

/** Part 9: the line after a failed send of the decision. */
export function ErrorLine({ children }: { children: ReactNode }) {
  return (
    <p
      role="alert"
      className="text-foreground flex items-start gap-1.5 text-sm leading-5"
    >
      <CircleXIcon
        aria-hidden
        className="text-destructive mt-0.5 size-4 shrink-0"
      />
      {children}
    </p>
  );
}

/** The card's frame: "Waits for" while open, `--card` once decided (decision-card.md, States). */
export const frameClass = (outcome: Outcome | null): string =>
  cn(
    'flex w-full min-w-0 flex-col gap-2 rounded-lg border p-3 transition-colors duration-(--duration-fast)',
    outcome === null
      ? 'bg-approval-subtle border-approval-border'
      : 'bg-card text-card-foreground border-border',
  );

/**
 * The asking agent's record under the stack's head (RN-04): the head is one line, so the label opens the body; the
 * chat's own request has none.
 */
export function OriginLabel({
  confirmation,
  byChat,
}: {
  confirmation: Confirmation;
  byChat: boolean;
}) {
  const locale = useLocale();
  if (byChat || confirmation.origin === null) return null;
  return (
    <RecordLabel
      origin={{
        ...confirmation.origin,
        name: builtinName(confirmation.origin, locale),
      }}
      variant="under"
      href={recordPath(confirmation.origin.recordId)}
    />
  );
}

/** What the waiting stack gives each of its cards: the head, whether the card is open and the id of its body. */
export type WaitingFrame = {
  head: ReactNode;
  expanded: boolean;
  bodyId: string;
};

export const WaitingFrameContext = createContext<WaitingFrame | null>(null);

/** What every waiting card receives from the stack (feed-widgets KD-1, «Запись реестра», a waiting card). */
export type WaitingCardProps = {
  confirmation: Confirmation;
  /** The conversation's root asks (MC-19). */
  byChat: boolean;
  /** Sends the decision and re-reads; rejects when the server did not take it. */
  onDecide: (decision: DecisionRequest) => Promise<void>;
};

/**
 * A card in the stack "Waiting for your answer" (message-queue.md, parts 4–7): the stack's head, then the card's body,
 * which scrolls, and its row of actions pinned under it. A folded card keeps its body mounted and hidden, so a draft
 * or marked answers survive folding.
 */
export function WaitingCard({
  label,
  confirmation,
  state,
  body,
  actions,
  column,
  onKeyDown,
}: {
  /** The card's group name (decision-card.md, Accessibility). */
  label: string;
  confirmation: Confirmation;
  state: 'open' | 'editing';
  body: ReactNode;
  actions: ReactNode;
  /** Below 480 px the buttons stand in a full-width column (decision-card.md, Sizes). */
  column: boolean;
  onKeyDown?: (event: KeyboardEvent<HTMLDivElement>) => void;
}) {
  const frame = useContext(WaitingFrameContext);
  if (frame === null) return null;
  return (
    <div
      role="group"
      aria-label={label}
      data-slot="waiting-card"
      data-decision-id={confirmation.decisionId}
      data-state={state}
      className={cn(
        'flex min-w-0 flex-col',
        frame.expanded && 'min-h-0 flex-1',
      )}
      onKeyDown={onKeyDown}
    >
      {frame.head}
      <div
        id={frame.bodyId}
        hidden={!frame.expanded}
        className="flex min-h-0 flex-1 flex-col"
      >
        <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto pb-3 text-[13px]">
          {body}
        </div>
        <div
          className={cn(
            'border-approval-border flex shrink-0 flex-wrap items-center gap-2 border-t py-2',
            column && 'max-[30rem]:flex-col max-[30rem]:items-stretch',
          )}
        >
          {actions}
        </div>
      </div>
    </div>
  );
}

/**
 * A row button: while sending, the pressed one shows the spinner in place of its label, at the same width.
 * `unavailable` keeps it in the Tab order (`aria-disabled`), its reason in `describedBy`.
 */
export function DecisionButton({
  label,
  variant,
  pressed,
  busy,
  onClick,
  buttonRef,
  unavailable,
  describedBy,
}: {
  label: string;
  variant: 'default' | 'destructive' | 'outline' | 'ghost';
  pressed: boolean;
  busy: boolean;
  onClick: () => void;
  buttonRef?: (element: HTMLButtonElement | null) => void;
  unavailable?: boolean;
  describedBy?: string;
}) {
  return (
    <Button
      ref={buttonRef}
      type="button"
      size="sm"
      variant={variant}
      disabled={busy}
      aria-busy={pressed || undefined}
      aria-disabled={unavailable || undefined}
      aria-describedby={describedBy}
      onClick={onClick}
      className="relative aria-disabled:opacity-50"
    >
      <span className={cn(pressed && 'opacity-0')}>{label}</span>
      {pressed && (
        <span
          aria-hidden
          className="absolute inset-0 flex items-center justify-center"
        >
          <StatusGlyph Icon={LoaderCircleIcon} spinning />
        </span>
      )}
    </Button>
  );
}

/**
 * Sending a card's decision (design-web.md KD-8): the pressed button while sending and the failure for the error line.
 * An answered card leaves the stack with the re-read; the stack moves the focus (message-queue.md, «Фокус в стопке»).
 */
export function useDecisionSend<Which extends string>(
  onDecide: (decision: DecisionRequest) => Promise<void>,
) {
  const [pressed, setPressed] = useState<Which | null>(null);
  const [failed, setFailed] = useState(false);

  const busy = pressed !== null;

  /** True when the server took the decision. */
  async function decide(
    which: Which,
    decision: DecisionRequest,
  ): Promise<boolean> {
    if (busy) return false;
    setPressed(which);
    setFailed(false);
    try {
      await onDecide(decision);
      return true;
    } catch {
      // The store has logged the failure. The card shows the error line and keeps what was typed and chosen
      // for a retry with the same button.
      setFailed(true);
      return false;
    } finally {
      setPressed(null);
    }
  }

  return {
    pressed,
    busy,
    failed,
    decide,
    clearFailure: () => setFailed(false),
  };
}

/**
 * A card's edit state, local to the card (design-web.md KD-8): the draft lives while the card is being edited (null
 * outside it). "Edit" puts focus in the field; "Cancel" and Esc drop the draft and return focus to "Edit".
 * Each card checks its own draft. `onCancel` runs with every cancel; Esc does nothing while a send is on its way.
 */
export function useCardEdit<Draft>({
  busy,
  onCancel,
}: {
  busy: boolean;
  onCancel: () => void;
}) {
  const [draft, setDraft] = useState<Draft | null>(null);
  const fieldRef = useRef<HTMLTextAreaElement | null>(null);
  const editButtonRef = useRef<HTMLButtonElement | null>(null);
  const pendingFocus = useRef<'field' | 'edit' | null>(null);
  const editing = draft !== null;

  useEffect(() => {
    const target = pendingFocus.current;
    pendingFocus.current = null;
    if (target === 'field') fieldRef.current?.focus();
    if (target === 'edit') editButtonRef.current?.focus();
  }, [editing]);

  const cancel = (): void => {
    pendingFocus.current = 'edit';
    onCancel();
    setDraft(null);
  };

  return {
    draft,
    setDraft,
    fieldRef,
    editButtonRef,
    start: (original: Draft): void => {
      pendingFocus.current = 'field';
      setDraft(original);
    },
    cancel,
    onKeyDown: (event: KeyboardEvent<HTMLElement>): void => {
      if (event.key !== 'Escape' || busy) return;
      event.preventDefault();
      cancel();
    },
  };
}
