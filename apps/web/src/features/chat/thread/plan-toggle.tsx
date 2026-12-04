'use client';

import { useTranslations } from 'next-intl';
import { ListChecksIcon } from 'lucide-react';
import { useStore } from 'zustand';
import { TooltipIconButton } from '@/components/tooltip-icon-button';
import { COMPOSER_ICON_BUTTON } from '@/features/chat/thread/composer-classes';
import type { SeedTarget } from '@/features/chat/composer-seed';
import { useShellServices } from '@/features/shell/shell-actions';
import { cn } from '@/lib/utils';

/** Plan mode of the target's next message (composerSeed), read by the toggle and the field's placeholder. */
export function usePlanMode(target: SeedTarget): boolean {
  const { composerSeed } = useShellServices();
  return useStore(composerSeed, (state) => state.plans.has(target));
}

/**
 * TC-02 «Agree on steps first» (turn-context KD-2): a `Button` with `aria-pressed` right after «+». Off — the
 * `ListChecks` icon and the MC-4 tooltip; on — the active fill with the icon and its label, which below 480 px
 * gives way to the icon alone. The name stays MC-4 in both states; `aria-pressed` carries the change.
 */
export function PlanToggle({ target }: { target: SeedTarget }) {
  const t = useTranslations('chat.composer.plan');
  const { composerSeed } = useShellServices();
  const on = usePlanMode(target);
  return (
    <TooltipIconButton
      tooltip={t('hint')}
      side="bottom"
      type="button"
      variant="ghost"
      size="icon"
      aria-label={t('name')}
      aria-pressed={on}
      onClick={() => composerSeed.setPlan(target, !on)}
      className={cn(
        COMPOSER_ICON_BUTTON,
        on &&
          'bg-state-active hover:bg-state-active text-foreground w-auto gap-1.5 px-2 touch:w-auto max-[30rem]:w-8 max-[30rem]:px-0 touch:max-[30rem]:w-10',
      )}
    >
      <ListChecksIcon className="size-4" />
      {on && <span className="text-sm max-[30rem]:hidden">{t('name')}</span>}
    </TooltipIconButton>
  );
}
