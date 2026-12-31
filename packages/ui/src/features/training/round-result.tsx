'use client';

import { useTranslations } from 'use-intl';

import type { TrainingView } from '@overture-os/contracts';

import type { RecommendationReason, RoundSummary } from './round-summary';
import { bestText } from './round-text';
import { useQuality, useUsdAmount } from './training-parts';

const TEXT = 'text-foreground text-ui break-words';

/**
 * The result's lines between the status and the course, in their order, each only when it has something to say: the
 * running attempt and the best so far, the recommendations, the missing ones or none better, the payback, too few
 * judged tasks, and how many attempts the round made.
 */
export function RoundResult({
  view,
  summary,
}: {
  view: TrainingView;
  summary: RoundSummary;
}) {
  const t = useTranslations('library.round');
  const tAttempt = useTranslations('library.attempt');
  const usd = useUsdAmount();
  const version = view.baseVersion;
  const quality = useQuality();

  const cost = (value: number | null) =>
    value === null ? tAttempt('undefined') : usd(value);

  const percent = (saving: number | null) =>
    Math.round(Math.abs(saving ?? 0) * 100);

  const reasonText = (reason: RecommendationReason): string => {
    switch (reason.kind) {
      case 'quality':
        return t('reason.quality', {
          quality: quality(reason.quality),
          baseQuality: quality(reason.baseQuality),
          version,
        });
      case 'cost':
        return reason.baseCost === null
          ? t('reason.costBaseNone', { cost: cost(reason.cost), version })
          : t('reason.cost', {
              cost: cost(reason.cost),
              baseCost: usd(reason.baseCost),
              version,
              percent: percent(reason.saving),
            });
      case 'balanced_more':
        return t('reason.balancedMore', {
          solved: reason.solved,
          assessed: reason.assessed,
          version,
          baseSolved: reason.baseSolved,
        });
      case 'balanced_cheaper':
        return t('reason.balancedCheaper', {
          version,
          percent: percent(reason.saving),
        });
    }
  };

  const running =
    view.status === 'running'
      ? (view.openAttempt ??
        summary.attempts.find(({ label }) => label?.kind === 'running')
          ?.number ??
        null)
      : null;

  const lines: string[] = [
    ...(running === null
      ? []
      : [t('running', { number: running, limit: view.attemptLimit })]),
    ...(summary.bestSoFar.length === 0
      ? []
      : [
          t('bestSoFar', {
            count: summary.bestSoFar.length,
            items: summary.bestSoFar
              .map(({ attempt, badge }) =>
                t('bestItem', {
                  number: attempt,
                  on: tAttempt(`on.${badge}`),
                }),
              )
              .join(', '),
          }),
        ]),
    ...summary.recommendations.map(({ attempt, badge, reasons }) =>
      t('recommendation', {
        number: attempt,
        badge: bestText(tAttempt, badge),
        reasons: reasons.map(reasonText).join('; '),
      }),
    ),
    ...summary.missing.map((recommendation) =>
      t(`missing.${recommendation}`, { version }),
    ),
    ...(summary.noneBetter ? [t('noneBetter', { version })] : []),
    ...(summary.payback === null
      ? []
      : [
          t('payback', {
            tasks: summary.payback.tasks,
            number: summary.payback.attempt,
          }),
        ]),
    ...(summary.fewAssessed ? [t('fewAssessed')] : []),
    ...(summary.count === null
      ? []
      : [
          summary.count.kind === 'no_attempt'
            ? t('noAttempt', { reason: summary.count.reason })
            : t('count', {
                attempts: summary.count.attempts,
                limit: summary.count.limit,
                reason: summary.count.reason ?? 'none',
              }),
        ]),
  ];

  return lines.map((line) => (
    <p key={line} className={TEXT}>
      {line}
    </p>
  ));
}
