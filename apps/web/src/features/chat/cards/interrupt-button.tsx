'use client';

import { useState } from 'react';
import { SquareIcon } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/ui/button';
import { focusShellTarget } from '@/lib/focus';
import { useComposerFocusTarget } from '@/lib/shell/beside-tab';

export type InterruptButtonProps = {
  /** Interrupts the agent; rejects when the server did not take it — the feed store has then logged the failure. */
  onInterrupt: () => Promise<void>;
};

/**
 * "Interrupt" next to "Send" while the agent works (UXRD KD-2, CV-05, MC-13). It only stops the
 * agent: the text in the field stays there, and a message to a working agent goes by "Send".
 * Focus returns to the field.
 */
export function InterruptButton({ onInterrupt }: InterruptButtonProps) {
  const [pending, setPending] = useState(false);
  const t = useTranslations('agents');
  const field = useComposerFocusTarget();

  async function interrupt(): Promise<void> {
    if (pending) return;
    setPending(true);
    focusShellTarget(field);
    try {
      await onInterrupt();
    } catch {
      // Handled by the feed store: logged once.
    } finally {
      setPending(false);
    }
  }

  return (
    <Button
      type="button"
      size="sm"
      variant="secondary"
      disabled={pending}
      aria-busy={pending || undefined}
      onClick={() => void interrupt()}
      // Below 480 px the composer's full row (turn-context DD §Risks) leaves room for the icon only; the name stays.
      className="max-[30rem]:aspect-square max-[30rem]:px-0"
    >
      <SquareIcon aria-hidden className="size-3.5 fill-current" />
      <span className="max-[30rem]:sr-only">{t('interrupt')}</span>
    </Button>
  );
}
