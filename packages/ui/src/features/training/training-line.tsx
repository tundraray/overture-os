'use client';

import { useTranslations } from 'use-intl';

import type { TrainingLineProps } from '../../lib/shell/shell-slots';

/**
 * Self-learning TR-01, MC-10: a past-task replay of a training, a test run's trainer and the agents below it take no
 * message (trainer-continue KD-1); a training's own conversation has `TrainerFooter`.
 */
export function TrainingLine({ testRun }: TrainingLineProps) {
  const t = useTranslations('chat.training');
  return (
    <p className="text-muted-foreground flex min-h-9 items-center px-2 text-body">
      {t(testRun ? 'testRunReadOnly' : 'readOnly')}
    </p>
  );
}
