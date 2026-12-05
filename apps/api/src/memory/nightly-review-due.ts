/** What the due rule of the nightly review reads (daily-learning design-core.md, KD-2). */
export interface NightlyReviewDueInput {
  /** The switch `nightlyReview` of `self_learning_settings`. */
  readonly enabled: boolean;
  /** The start of the last review (`nightly_review_state`); null before the first. */
  readonly lastStartedAt: Date | null;
  /** The administrator's last save of `self_learning_settings`; null while the defaults stand. */
  readonly settingsSavedAt: Date | null;
  readonly now: Date;
}

/**
 * The review is due when it is switched on and the last midnight that has come, in the process's time zone, is
 * later than the last review and later than the last save of the settings: switching on during the day waits for
 * the next midnight, and a midnight missed while the server was down gives one review after it starts.
 */
export function nightlyReviewDue({
  enabled,
  lastStartedAt,
  settingsSavedAt,
  now,
}: NightlyReviewDueInput): boolean {
  if (!enabled) return false;
  const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const after = (moment: Date | null) =>
    moment === null || midnight.getTime() > moment.getTime();
  return after(lastStartedAt) && after(settingsSavedAt);
}
