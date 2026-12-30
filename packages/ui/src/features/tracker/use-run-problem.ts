'use client';

import { useTranslations } from 'use-intl';

import type { TrackerRun } from '@overture-os/contracts';

import { failureReasonText } from '../../agent-format';

/** Why a run has no answer: the chat did not take it, or its work failed; `null` — neither. */
export function useRunProblem(): (run: TrackerRun) => string | null {
  const t = useTranslations('tracker');
  const tErrors = useTranslations('errors');
  return ({ refusal, answer, failure }) => {
    if (refusal !== null)
      return t('run.refused', { reason: t(`refusals.${refusal}`) });
    if (answer !== null || failure === null) return null;
    return tErrors('failedEvent', {
      reason: failureReasonText(tErrors, failure).text,
    });
  };
}
