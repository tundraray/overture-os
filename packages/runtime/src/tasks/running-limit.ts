import {
  LIMITED_AGENT_TASK_TYPES,
  parseSettingsValue,
  TaskStatusSchema,
} from '@overture-os/contracts';
import type { SettingsRepository } from '@overture-os/db';

import type { Task } from './task-control';

/**
 * How many agents of one owner may be `running` at once (turn-context KD-7): `running_agents_settings.perUser`,
 * read anew each time; `0` — no limit.
 */
export async function readRunningLimit(
  settingsRows: Pick<SettingsRepository, 'read'>,
): Promise<number> {
  const row = await settingsRows.read('running_agents_settings');
  return parseSettingsValue('running_agents_settings', row.value).perUser;
}

/**
 * Whether an agent waits for a free slot of its owner: it is `queued`, its type is under the limit and the owner's running agents fill a limit
 * above zero. The claim's query skips exactly these agents (`RuntimeTasksRepository.findReady`).
 */
export function waitsForSlot(
  task: Pick<Task, 'type' | 'status' | 'ownerId'>,
  ownerRunning: number,
  perOwner: number,
): boolean {
  return (
    task.status === TaskStatusSchema.enum.queued &&
    LIMITED_AGENT_TASK_TYPES.includes(task.type) &&
    task.ownerId !== null &&
    perOwner > 0 &&
    ownerRunning >= perOwner
  );
}
