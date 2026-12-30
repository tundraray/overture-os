import {
  and,
  desc,
  eq,
  inArray,
  isNotNull,
  isNull,
  notInArray,
  sql,
  type SQL,
} from 'drizzle-orm';

import { TaskStatusSchema } from '@overture-os/contracts';

import type { Db } from '../db';
import { conversations, runtimeTasks, trainings } from '../schema';

import { seesRootProject, seesTree } from './project-visibility';

/** A row of `trainings`. */
export type TrainingRow = typeof trainings.$inferSelect;

/** A row whose agent is set: every training, and a test run once its agent is created. */
export type AgentTrainingRow = TrainingRow & {
  readonly agentId: string;
  readonly baseVersionId: string;
};

/** Where an unfinished test run is. */
export interface RunningTestRun {
  readonly threadId: string;
  readonly title: string | null;
}

const { queued, running, waiting } = TaskStatusSchema.enum;
const unfinished = [queued, running, waiting];

/**
 * Drizzle queries of `trainings` (self-learning design-training.md, KD-6): whether a training runs is the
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

  /** The agent's trainings and test runs whose `trainer` task has not finished; a training has no `description`. */
  async unfinishedOf(agentId: string): Promise<TrainingRow[]> {
    const rows = await this.db.client
      .select({ training: trainings })
      .from(trainings)
      .innerJoin(runtimeTasks, eq(runtimeTasks.taskId, trainings.id))
      .where(
        and(
          eq(trainings.agentId, agentId),
          inArray(runtimeTasks.status, unfinished),
        ),
      );
    return rows.map((row) => row.training);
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

  /** The conversations among a round's past tasks that are not deleted and whose project `viewerId` sees. */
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

  /** The agent's trainings `ownerId` started, oldest first, each with the status of its `trainer` task; test runs left out. */
  ofAgent(
    agentId: string,
    ownerId: string,
  ): Promise<{ training: TrainingRow; status: string }[]> {
    return this.db.client
      .select({ training: trainings, status: runtimeTasks.status })
      .from(trainings)
      .innerJoin(runtimeTasks, eq(runtimeTasks.taskId, trainings.id))
      .where(
        and(
          eq(trainings.agentId, agentId),
          isNull(trainings.description),
          eq(runtimeTasks.ownerId, ownerId),
        ),
      )
      .orderBy(runtimeTasks.createdSeq);
  }

  /**
   * Writes the columns given: the round's lists, a test run's activation mark, tests, plan and taken agent, or the cap
   * and an empty cap mark of a new spend window.
   */
  async update(
    id: string,
    patch: Partial<
      Pick<
        TrainingRow,
        | 'baseReplays'
        | 'attempts'
        | 'roundEnds'
        | 'activatedAt'
        | 'activatedBy'
        | 'tests'
        | 'plan'
        | 'takenAgentId'
        | 'capUsd'
        | 'cappedAt'
      >
    >,
  ): Promise<void> {
    await this.db.client
      .update(trainings)
      .set(patch)
      .where(eq(trainings.id, id));
  }

  /**
   * Starts a training's next round (trainer-continue design-server.md, KD-4): the new base, goal, tasks and list of
   * round ends, the round's number one up and its start now. The attempts of earlier rounds stay.
   */
  async startRound(
    id: string,
    round: Pick<
      TrainingRow,
      'baseVersionId' | 'goal' | 'baseReplays' | 'roundEnds'
    >,
  ): Promise<void> {
    await this.db.client
      .update(trainings)
      .set({
        ...round,
        round: sql`${trainings.round} + 1`,
        roundStartedAt: sql`now()`,
      })
      .where(eq(trainings.id, id));
  }

  /** Sets a test run's agent once; false when it already had one. */
  async setAgent(
    id: string,
    agent: { readonly agentId: string; readonly baseVersionId: string },
  ): Promise<boolean> {
    const changed = await this.db.client
      .update(trainings)
      .set(agent)
      .where(and(eq(trainings.id, id), isNull(trainings.agentId)))
      .returning({ id: trainings.id });
    return changed.length > 0;
  }

  /** Marks the stop at the cap once; false when it was already marked. */
  async markCapped(id: string): Promise<boolean> {
    const changed = await this.db.client
      .update(trainings)
      .set({ cappedAt: new Date() })
      .where(and(eq(trainings.id, id), isNull(trainings.cappedAt)))
      .returning({ id: trainings.id });
    return changed.length > 0;
  }
}
