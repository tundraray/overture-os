'use client';

import { useTranslations } from 'use-intl';

import type { SendRefusal, TrackerRun } from '@overture-os/contracts';

import { failureReasonText } from '../../agent-format';

/** Why a chat did not take a run, “Didn't start: the agent is unavailable”. */
export function useRefusalText(): (refusal: SendRefusal) => string {
  const t = useTranslations('tracker');
  return (refusal) => t('run.refused', { reason: t(`refusals.${refusal}`) });
}

/** Why a run has no answer: the chat did not take it, or its work failed; `null` — neither. */
export function useRunProblem(): (run: TrackerRun) => string | null {
  const refusalText = useRefusalText();
  const tErrors = useTranslations('errors');

  return ({ refusal, answer, failure }) => {
    if (refusal !== null) return refusalText(refusal);
    if (answer !== null || failure === null) return null;

    return tErrors('failedEvent', {
      reason: failureReasonText(tErrors, failure).text,
    });
  };
}
