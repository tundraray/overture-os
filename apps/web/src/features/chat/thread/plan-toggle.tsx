'use client';

import { PlanToggle as SharedPlanToggle } from '@overture-os/ui';
import { useStore } from 'zustand';

import type { SeedTarget } from '@/lib/shell/composer-seed';
import { useShellServices } from '@/lib/shell/shell-services';

/** Plan mode of the target's next message (composerSeed), read by the toggle and the field's placeholder. */
export function usePlanMode(target: SeedTarget): boolean {
  const { composerSeed } = useShellServices();
  return useStore(composerSeed, (state) => state.plans.has(target));
}

export function PlanToggle({ target }: { target: SeedTarget }) {
  const { composerSeed } = useShellServices();
  const on = usePlanMode(target);
  return (
    <SharedPlanToggle
      on={on}
      onChange={(next) => composerSeed.setPlan(target, next)}
    />
  );
}
