import { parseSettingsValue, TaskStatusSchema } from '@overture-os/contracts';
import type { SettingsRepository } from '@overture-os/db';
import type { Task } from './task-control';

/**
 * How many tasks of one owner may be `running` at once (turn-context KD-7): `running_agents_settings.perEmployee`,
 * read anew each time; `0` — no limit.
 */
export async function readRunningLimit(
  settingsRows: Pick<SettingsRepository, 'read'>,
): Promise<number> {
  const row = await settingsRows.read('running_agents_settings');
  return parseSettingsValue('running_agents_settings', row.value).perEmployee;
}

/**
 * Whether a task waits for a free slot of its owner: it is `queued` and the owner's running tasks fill a limit
 * above zero. The claim's query skips exactly these tasks (`RuntimeTasksRepository.findReady`).
 */
export function waitsForSlot(
  task: Pick<Task, 'status' | 'ownerId'>,
  ownerRunning: number,
  perOwner: number,
): boolean {
  return (
    task.status === TaskStatusSchema.enum.queued &&
    task.ownerId !== null &&
    perOwner > 0 &&
    ownerRunning >= perOwner
  );
}
