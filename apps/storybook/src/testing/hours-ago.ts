/** A moment `hours` before now, for a list that groups its rows by day. */
export const hoursAgo = (hours: number): string =>
  new Date(Date.now() - hours * 3_600_000).toISOString();

/** The time zone of this computer, in which its schedules run. */
export const TIME_ZONE = Intl.DateTimeFormat().resolvedOptions().timeZone;

/** The moment `days` from today at `hour` o'clock of this computer; negative — in the past. */
export const onDay = (days: number, hour = 9): string => {
  const date = new Date();
  date.setDate(date.getDate() + days);
  date.setHours(hour, 0, 0, 0);
  return date.toISOString();
};
