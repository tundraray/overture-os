import type { TrackerRun } from '@overture-os/contracts';

const RECENT_MS = 7 * 24 * 60 * 60 * 1000;

export type RunGroup = {
  key: string;
  /** The runs of the last seven days; otherwise of one month. */
  recent: boolean;
  runs: [TrackerRun, ...TrackerRun[]];
};

/** Runs, the latest first, by the last seven days and then by the month in the browser's time zone. */
export function runGroups(runs: readonly TrackerRun[], now: Date): RunGroup[] {
  const groups: RunGroup[] = [];

  for (const run of runs) {
    const at = new Date(run.at);
    const recent = now.getTime() - at.getTime() < RECENT_MS;
    const key = recent ? 'recent' : `${at.getFullYear()}-${at.getMonth()}`;
    const last = groups.at(-1);
    if (last?.key === key) last.runs.push(run);
    else groups.push({ key, recent, runs: [run] });
  }

  return groups;
}
