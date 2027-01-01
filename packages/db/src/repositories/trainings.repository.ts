import {
  and,
  desc,
  eq,
  inArray,
  isNotNull,
  isNull,
  notInArray,
  type SQL,
} from 'drizzle-orm';

import { TaskStatusSchema } from '@overture-os/contracts';

import type { Db } from '../db';
import { conversations, runtimeTasks, trainings } from '../schema';

import { seesRootProject, seesTree } from './project-visibility';

/** A row of `trainings`. */
export type TrainingRow = typeof trainings.$inferSelect;

/** Where an unfinished test run is. */
export interface RunningTestRun {
  readonly threadId: string;
  readonly title: string | null;
}

const { queued, running, waiting } = TaskStatusSchema.enum;
const unfinished = [queued, running, waiting];

/**
 * Drizzle queries of `trainings`: whether a training runs is the
 * status of its `trainer` task, whose id is the training's.
 */
export class TrainingsRepository {
  constructor(private readonly db: Db) {}

  async insert(row: typeof trainings.$inferInsert): Promise<void> {
    await this.db.client.insert(trainings).values(row);
  }

  async find(id: string): Promise<TrainingRow | undefined> {
    const [row] = await this.db.client
      .select()
      .from(trainings)
      .where(eq(trainings.id, id));

    return row;
  }

  /** The agent's training whose `trainer` task has not finished; a test run, which has a `description`, is none. */
  async runningTraining(agentId: string): Promise<TrainingRow | undefined> {
    const [row] = await this.db.client
      .select({ training: trainings })
      .from(trainings)
      .innerJoin(runtimeTasks, eq(runtimeTasks.taskId, trainings.id))
      .where(
        and(
          eq(trainings.agentId, agentId),
          isNull(trainings.description),
          inArray(runtimeTasks.status, unfinished),
        ),
      );

    return row?.training;
  }

  /** The conversation the owner's unfinished test run is in, with its title; one in a project he does not see is none. */
  runningTestRun(ownerId: string): Promise<RunningTestRun | undefined> {
    return this.unfinishedTestRun(eq(runtimeTasks.ownerId, ownerId), ownerId);
  }

  /** The conversation the agent's unfinished test run is in, as `viewerId`, who starts a training of it, sees it. */
  runningTestRunOf(
    agentId: string,
    viewerId: string,
  ): Promise<RunningTestRun | undefined> {
    return this.unfinishedTestRun(eq(trainings.agentId, agentId), viewerId);
  }

  /** The conversations among past tasks that are not deleted and whose project `viewerId` sees. */
  async availablePastTasks(
    conversationIds: readonly string[],
    viewerId: string,
  ): Promise<string[]> {
    const rows = await this.db.client
      .select({ id: runtimeTasks.taskId })
      .from(runtimeTasks)
      .where(
        and(
          inArray(runtimeTasks.taskId, [...conversationIds]),
          isNull(runtimeTasks.deletedAt),
          seesTree(runtimeTasks.rootId, viewerId),
        ),
      );

    return rows.map((row) => row.id);
  }

  /** An unfinished test run — its `trainer` task — meeting `where` in a conversation whose project `viewerId` sees. */
  private async unfinishedTestRun(
    where: SQL,
    viewerId: string,
  ): Promise<RunningTestRun | undefined> {
    const [row] = await this.db.client
      .select({ threadId: conversations.id, title: conversations.title })
      .from(trainings)
      .innerJoin(runtimeTasks, eq(runtimeTasks.taskId, trainings.id))
      .innerJoin(conversations, eq(conversations.id, runtimeTasks.rootId))
      .where(
        and(
          where,
          seesRootProject(conversations.projectId, viewerId),
          isNotNull(trainings.description),
          inArray(runtimeTasks.status, unfinished),
        ),
      )
      .limit(1);

    return row;
  }

  /** The agent's latest finished training outside a deleted tree; test runs left out. */
  async latestFinished(agentId: string): Promise<TrainingRow | undefined> {
    const [row] = await this.db.client
      .select({ training: trainings })
      .from(trainings)
      .innerJoin(runtimeTasks, eq(runtimeTasks.taskId, trainings.id))
      .where(
        and(
          eq(trainings.agentId, agentId),
          isNull(trainings.description),
          notInArray(runtimeTasks.status, unfinished),
          isNull(runtimeTasks.deletedAt),
        ),
      )
      .orderBy(desc(runtimeTasks.createdSeq))
      .limit(1);

    return row?.training;
  }

  /** The trainings of the agent `ownerId` started, oldest first, the test run that created it included. */
  async ofAgent(agentId: string, ownerId: string): Promise<TrainingRow[]> {
    const rows = await this.db.client
      .select({ training: trainings })
      .from(trainings)
      .innerJoin(runtimeTasks, eq(runtimeTasks.taskId, trainings.id))
      .where(
        and(eq(trainings.agentId, agentId), eq(runtimeTasks.ownerId, ownerId)),
      )
      .orderBy(runtimeTasks.createdSeq);

    return rows.map((row) => row.training);
  }

  async update(
    id: string,
    patch: Partial<Pick<TrainingRow, 'agentId' | 'plan' | 'activations'>>,
  ): Promise<void> {
    await this.db.client
      .update(trainings)
      .set(patch)
      .where(eq(trainings.id, id));
  }
}
