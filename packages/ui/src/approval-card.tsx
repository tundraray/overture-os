'use client';

// Copied from the assistant-ui registry item `elements-approval-card` (MIT; THIRD_PARTY_NOTICES.md) and styled with the
// roles of decision-card.md: the registry's `paper` surface is the waiting stack's frame, its `field` details are our
// argument rows, its `ink` and `ghost` buttons are shadcn `button` variants. Changed: the card is split into its
// summary (title, subtitle, details) and its row of answers, because the waiting stack scrolls the body and pins the
// row under it; the three answers keep their roles — allow once, always allow, deny — and stand primary first; a
// pressed answer shows the spinner in place of its label while it is sent; the receipt states (`running`, `done`,
// `denied`) are removed, since the outcome stands on the call's row in the feed; `command`, `description`, `icon` and
// the `destructive` variant are removed.
import { LoaderCircleIcon } from 'lucide-react';
import { useId, type ReactNode } from 'react';
import { useTranslations } from 'use-intl';

import { Button } from './button';
import { StatusGlyph } from './status-glyph';
import { cn } from './utils';

/** The card's head inside the stack: the action as its title, the technical name as its subtitle, then its details. */
export function ApprovalCardSummary({
  title,
  subtitle,
  children,
}: {
  title: ReactNode;
  subtitle?: string;
  /** The details: the request's arguments as label — value rows. */
  children: ReactNode;
}) {
  return (
    <>
      <div data-slot="approval-card" className="flex min-w-0 flex-col">
        <p className="flex min-w-0 items-baseline gap-1.5">{title}</p>
        {subtitle !== undefined && (
          <p className="text-muted-foreground text-caption font-medium break-words">
            {subtitle}
          </p>
        )}
      </div>
      {children}
    </>
  );
}

/**
 * One answer of a card's row: while sending, the pressed one shows the spinner in place of its label, at the same
 * width. `unavailable` keeps it in the Tab order (`aria-disabled`), its reason in `describedBy`.
 */
export function ApprovalButton({
  label,
  variant,
  pressed,
  busy,
  onClick,
  buttonRef,
  unavailable,
  describedBy,
  keyShortcuts,
  className,
}: {
  label: ReactNode;
  variant: 'default' | 'destructive' | 'outline' | 'ghost';
  pressed: boolean;
  busy: boolean;
  onClick: () => void;
  buttonRef?: (element: HTMLButtonElement | null) => void;
  unavailable?: boolean;
  describedBy?: string;
  /** The keys that press it (`aria-keyshortcuts`). */
  keyShortcuts?: string;
  /** Its place in the row where the card needs another, such as the main button on top of a column. */
  className?: string;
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
      aria-keyshortcuts={keyShortcuts}
      onClick={onClick}
      className={cn('relative aria-disabled:opacity-50', className)}
    >
      <span className={cn('flex items-center gap-1.5', pressed && 'opacity-0')}>
        {label}
      </span>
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

/** One of the three answers: its label, whether it is the one being sent, and what pressing it does. */
type ApprovalAnswer = { label: string; pressed: boolean; onClick: () => void };

/**
 * The card's row of answers (decision-card.md, «Действие»): allow once (`default`), always allow (`outline`) when the
 * request takes it, and deny — `ghost` beside the third answer, `outline` otherwise. `elsewhere` — the call belongs to
 * another computer of the user: the answers stay in the Tab order and do nothing, the reason stands under them.
 */
export function ApprovalActions({
  allowOnce,
  alwaysAllow,
  deny,
  busy,
  elsewhere = false,
}: {
  allowOnce: ApprovalAnswer;
  alwaysAllow?: ApprovalAnswer;
  deny: ApprovalAnswer;
  busy: boolean;
  elsewhere?: boolean;
}) {
  const reasonId = useId();

  const propsOf = (answer: ApprovalAnswer) => ({
    ...answer,
    busy,
    ...(elsewhere && {
      unavailable: true,
      describedBy: reasonId,
      onClick: () => undefined,
    }),
  });

  return (
    <>
      <ApprovalButton variant="default" {...propsOf(allowOnce)} />
      {alwaysAllow !== undefined && (
        <ApprovalButton variant="outline" {...propsOf(alwaysAllow)} />
      )}
      <ApprovalButton
        variant={alwaysAllow === undefined ? 'outline' : 'ghost'}
        {...propsOf(deny)}
      />
      {elsewhere && <ElsewhereReason id={reasonId} />}
    </>
  );
}

/** Why nobody can answer the card here: it belongs to another computer. */
export function ElsewhereReason({ id }: { id: string }) {
  const t = useTranslations('agents.decision');
  return (
    <p id={id} className="text-muted-foreground w-full text-caption">
      {t('otherDesktop')}
    </p>
  );
}
