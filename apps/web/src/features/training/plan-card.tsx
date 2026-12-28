'use client';
import {
  TrainerPlanCard as SharedPlanCard,
  type WaitingCardProps,
} from '@overture-os/ui';
import { useStore } from 'zustand';
import { useShellServices } from '@/lib/shell/shell-services';
import { logger } from '@/lib/logger';

export function TrainerPlanCard(props: WaitingCardProps) {
  const { currentUser } = useShellServices();
  const capUsd = useStore(
    currentUser,
    (state) => state.user?.trainingCapUsd ?? null,
  );
  return <SharedPlanCard {...props} capUsd={capUsd} logger={logger} />;
}
