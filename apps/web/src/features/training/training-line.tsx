'use client';

import { useTranslations } from 'next-intl';

/**
 * Self-learning TR-01, MC-10: a past-task replay of a training, a test run's trainer and the agents below it take no
 * message (trainer-continue KD-1); a training's own conversation has `TrainerFooter`.
 */
export function TrainingLine({ testRun }: { testRun: boolean }) {
  const t = useTranslations('chat.training');
  return (
    <p className="text-muted-foreground flex min-h-9 items-center px-2 text-sm leading-5">
      {t(testRun ? 'testRunReadOnly' : 'readOnly')}
    </p>
  );
}
