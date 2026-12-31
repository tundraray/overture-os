/** A moment `hours` before now, for a list that groups its rows by day. */
export const hoursAgo = (hours: number): string =>
  new Date(Date.now() - hours * 3_600_000).toISOString();
