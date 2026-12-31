import type { TrackerWhen } from '@overture-os/contracts';

import type { TrackerTranslator } from '../../translators';

/** ISO days 1–7 by their catalogue key: the week starts on Monday. */
export const DAYS = [
  [1, 'mon'],
  [2, 'tue'],
  [3, 'wed'],
  [4, 'thu'],
  [5, 'fri'],
  [6, 'sat'],
  [7, 'sun'],
] as const;

/** How a task repeats, without the time of day: “On weekdays”, “Mon, Wed, Fri”, “Every 3 hours”. */
export function repeatsText(
  t: TrackerTranslator,
  when: TrackerWhen | null,
): string {
  if (when === null) return t('rule.kind.once');

  const { rule } = when;

  switch (rule.kind) {
    case 'once':
    case 'daily':
      return t(`rule.kind.${rule.kind}`);
    case 'every_hours':
      return t('rule.everyHours', { hours: rule.hours });
    case 'weekdays': {
      const days = DAYS.filter(([day]) => rule.days.includes(day));
      if (days.length === DAYS.length) return t('rule.kind.daily');
      if (days.length === 5 && days.every(([day]) => day <= 5)) {
        return t('rule.workdays');
      }

      return days.map(([, key]) => t(`rule.dayShort.${key}`)).join(', ');
    }
  }
}

/** How a task repeats with the time of day: “On weekdays at 09:00”; the day of “Once” stands beside it as the next run. */
export function ruleText(t: TrackerTranslator, when: TrackerWhen): string {
  const { rule } = when;
  const repeats = repeatsText(t, when);
  return rule.kind === 'daily' || rule.kind === 'weekdays'
    ? t('rule.atTime', { repeats, time: rule.time })
    : repeats;
}
