'use client';

import { ListChecksIcon } from 'lucide-react';
import { useTranslations } from 'use-intl';
import { useStore } from 'zustand';

import type { SeedTarget } from '@overture-os/client';

import { COMPOSER_ICON_BUTTON } from '../../../composer-add-menu';
import { useShellServices } from '../../../lib/shell/shell-services';
import { TooltipIconButton } from '../../../tooltip-icon-button';
import { cn } from '../../../utils';

/** Plan mode of the target's next message (composerSeed), read by the toggle and the field's placeholder. */
export function usePlanMode(target: SeedTarget): boolean {
  const { composerSeed } = useShellServices();
  return useStore(composerSeed, (state) => state.plans.has(target));
}

export function PlanToggle({ target }: { target: SeedTarget }) {
  const { composerSeed } = useShellServices();
  const on = usePlanMode(target);
  const t = useTranslations('chat.composer.plan');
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
          'bg-state-active hover:bg-state-active text-foreground w-auto gap-1.5 px-2 touch:w-auto @max-[30rem]:w-8 @max-[30rem]:px-0 touch:@max-[30rem]:w-10',
      )}
    >
      <ListChecksIcon className="size-4" />
      {on && <span className="text-ui @max-[30rem]:hidden">{t('name')}</span>}
    </TooltipIconButton>
  );
}
