import { ModelCallPurposeSchema } from '@overture-os/contracts';
import type { TaskSpendRow } from '@overture-os/db';

/** What the calls of some work cost; with `unpriced` calls of an unknown price the cost is only the least it was. */
export interface Spend {
  readonly costUsd: number;
  readonly unpriced: number;
}

/** The shares of an item's spend, in the order they are told. */
export const SPEND_SHARES = [
  'lead',
  'subagents',
  'earlier_runs',
  'compaction',
  'schedule',
] as const;
export type SpendShare = (typeof SPEND_SHARES)[number];

/** Whose calls the spend is made of. */
export interface SpendTasks {
  /** The main agents of the item. */
  readonly leadIds: ReadonlySet<string>;
  /** The earlier runs of the same assignment with everything under them. */
  readonly earlierIds: ReadonlySet<string>;
  /** A schedule started every conversation of the item: all it spent is the schedule's checks. */
  readonly startedBySchedule: boolean;
}

const { compaction, schedule } = ModelCallPurposeSchema.enum;

/** The one share a call belongs to: the first that fits. */
function shareOf(
  { taskId, purpose }: Pick<TaskSpendRow, 'taskId' | 'purpose'>,
  { leadIds, earlierIds, startedBySchedule }: SpendTasks,
): SpendShare {
  if (purpose === compaction) return 'compaction';
  if (earlierIds.has(taskId)) return 'earlier_runs';
  const byLead = leadIds.has(taskId);
  if (startedBySchedule || (byLead && purpose === schedule)) return 'schedule';
  return byLead ? 'lead' : 'subagents';
}

export const sumSpend = (parts: readonly Spend[]): Spend => ({
  costUsd: parts.reduce((sum, part) => sum + part.costUsd, 0),
  unpriced: parts.reduce((sum, part) => sum + part.unpriced, 0),
});

/** The spend of an item by share: every call is in exactly one. */
export function spendShares(
  calls: readonly TaskSpendRow[],
  tasks: SpendTasks,
): Record<SpendShare, Spend> {
  const of = (share: SpendShare) =>
    sumSpend(calls.filter((call) => shareOf(call, tasks) === share));
  return {
    lead: of('lead'),
    subagents: of('subagents'),
    earlier_runs: of('earlier_runs'),
    compaction: of('compaction'),
    schedule: of('schedule'),
  };
}
