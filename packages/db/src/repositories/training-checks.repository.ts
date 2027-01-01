import { asc, eq, inArray, sql } from 'drizzle-orm';

import type { Db } from '../db';
import { conversations, runtimeTasks, trainingChecks } from '../schema';

/** A row of `training_checks`. */
export type TrainingCheckRow = typeof trainingChecks.$inferSelect;

/** A check with the status of its task and the trainer's call that started it. */
export interface StartedCheckRow {
  readonly check: TrainingCheckRow;
  readonly status: string;
  readonly callId: string;
}

/** Drizzle queries of `training_checks`. */
export class TrainingChecksRepository {
  constructor(private readonly db: Db) {}

  async insert(row: typeof trainingChecks.$inferInsert): Promise<void> {
    await this.db.client.insert(trainingChecks).values(row);
  }

  async find(id: string): Promise<TrainingCheckRow | undefined> {
    const [row] = await this.db.client
      .select()
      .from(trainingChecks)
      .where(eq(trainingChecks.id, id));

    return row;
  }

  /** The checks of the trainings, oldest first. */
  async ofTrainings(
    trainingIds: readonly string[],
  ): Promise<StartedCheckRow[]> {
    if (trainingIds.length === 0) return [];

    return this.db.client
      .select({
        check: trainingChecks,
        status: runtimeTasks.status,
        callId: sql<string>`${conversations.startCallId}`,
      })
      .from(trainingChecks)
      .innerJoin(runtimeTasks, eq(runtimeTasks.taskId, trainingChecks.id))
      .innerJoin(conversations, eq(conversations.id, trainingChecks.id))
      .where(inArray(trainingChecks.trainingId, [...trainingIds]))
      .orderBy(asc(runtimeTasks.createdSeq));
  }

  async update(
    id: string,
    patch: Pick<TrainingCheckRow, 'tasks'>,
  ): Promise<void> {
    await this.db.client
      .update(trainingChecks)
      .set(patch)
      .where(eq(trainingChecks.id, id));
  }
}
