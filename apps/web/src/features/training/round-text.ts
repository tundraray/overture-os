import type { useTranslations } from 'next-intl';
import { attemptGains, type AttemptOutcome } from '@overture-os/contracts';
import type { Against, BestBadge, CheckLine } from './round-summary';

export type Translate = ReturnType<typeof useTranslations<'library.attempt'>>;

/** The words of the recommendations that chose an attempt: its badge and its line in the result. */
export const bestText = (t: Translate, badge: BestBadge): string =>
  t('badge.best', { on: t(`on.${badge}`) });

/** The attempt's check line: passed, passed but not the best and why, failed and why, or not judged. */
export function checkText(
  t: Translate,
  line: CheckLine,
  {
    quality,
    usd,
    baseVersion,
  }: {
    quality: (value: number | null) => string;
    usd: (value: number) => string;
    baseVersion: number;
  },
): string {
  const against = (side: Against) =>
    'attempt' in side
      ? { kind: 'attempt', number: side.attempt }
      : { kind: 'version', number: side.version };
  const cost = (value: number | null) =>
    value === null ? t('undefined') : usd(value);
  switch (line.kind) {
    case 'passed':
      return t('passed', {
        quality: quality(line.quality),
        baseQuality: quality(line.baseQuality),
        version: baseVersion,
      });
    case 'not_best':
      return t('notBest', {
        quality: quality(line.quality),
        baseQuality: quality(line.baseQuality),
        version: baseVersion,
        why: line.why
          .map((shortfall) => {
            switch (shortfall.kind) {
              case 'quality':
              case 'solved_same_not_cheaper':
                return t(`why.${shortfall.kind}`, against(shortfall.against));
              case 'cost':
                return t('why.cost', {
                  ...against(shortfall.against),
                  cost: cost(shortfall.cost),
                  otherCost: cost(shortfall.otherCost),
                });
              case 'solved':
                return t('why.solved', {
                  ...against(shortfall.against),
                  solved: shortfall.solved,
                  otherSolved: shortfall.otherSolved,
                });
              case 'solved_none':
                return t('why.solved_none');
            }
          })
          .join('; '),
      });
    case 'critical_error':
    case 'below_threshold':
    case 'below_base':
    case 'low_coverage':
      return t('failedCheck', {
        reason: failureText(t, line, { quality, baseVersion }),
      });
    case 'not_judged':
      return line.cause === 'failed'
        ? line.reason === null
          ? t('notJudged.failedBare')
          : t('notJudged.failed', { reason: withoutFinalPeriod(line.reason) })
        : t(`notJudged.${line.cause}`);
  }
}

/** A reason written as a sentence, so the message that ends it with a period does not double it. */
const withoutFinalPeriod = (text: string): string => text.replace(/\.+$/, '');

type FailedLine = Extract<
  CheckLine,
  { kind: 'critical_error' | 'below_threshold' | 'below_base' | 'low_coverage' }
>;

/** Why an attempt failed the check: the check line's reason and the activation dialog's warning. */
export function failureText(
  t: Translate,
  line: FailedLine,
  {
    quality,
    baseVersion,
  }: { quality: (value: number | null) => string; baseVersion: number },
): string {
  switch (line.kind) {
    case 'critical_error':
      return t('failure.critical_error', {
        task: line.task === null ? 'none' : String(line.task),
        error:
          line.error === null
            ? t('outcome.critical')
            : withoutFinalPeriod(line.error),
      });
    case 'below_threshold':
      return t('failure.below_threshold', {
        quality: quality(line.quality),
        threshold: quality(line.threshold),
      });
    case 'below_base':
      return t('failure.below_base', {
        quality: quality(line.quality),
        baseQuality: quality(line.baseQuality),
        version: baseVersion,
        drop: quality(line.drop),
      });
    case 'low_coverage':
      return t('failure.low_coverage', {
        assessed: line.assessed,
        tasks: line.tasks,
      });
  }
}

/** "Solved {s} of {x} · {c} per solved task" with the saving against the base. */
export function numbersLine(
  t: Translate,
  outcome: AttemptOutcome,
  usd: (value: number) => string,
): string {
  const cost = outcome.attempt.costPerSolved;
  if (cost === null) return t('numbersNone', { assessed: outcome.assessed });
  const saving = attemptGains(outcome).costSaving;
  const percent = saving === null ? 0 : Math.round(Math.abs(saving) * 100);
  return t('numbers', {
    solved: outcome.attempt.solved,
    assessed: outcome.assessed,
    cost: usd(cost),
    percent,
    trend:
      saving === null
        ? 'none'
        : percent === 0
          ? 'same'
          : saving > 0
            ? 'cheaper'
            : 'dearer',
  });
}
