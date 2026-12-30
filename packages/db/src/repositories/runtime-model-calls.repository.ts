import { and, asc, eq, gte, inArray, lt, sql } from 'drizzle-orm';
import type { Db } from '../db';
import { runtimeModelCalls, runtimeTasks } from '../schema';

export type NewRuntimeModelCallRow = Required<
  Pick<
    typeof runtimeModelCalls.$inferInsert,
    | 'callId'
    | 'ownerId'
    | 'taskId'
    | 'model'
    | 'inputTokens'
    | 'outputTokens'
    | 'cacheReadTokens'
    | 'cacheWriteTokens'
    | 'costUsd'
    | 'purpose'
    | 'calledAt'
  >
>;

/** A call of a task as a run's profile reads it; `inputTokens` already holds the cache tokens. */
export type ModelCallRow = Pick<
  typeof runtimeModelCalls.$inferSelect,
  | 'model'
  | 'inputTokens'
  | 'outputTokens'
  | 'cacheReadTokens'
  | 'cacheWriteTokens'
  | 'costUsd'
> & { readonly taskId: string };

/** The calls a task made on one model for one purpose. */
export interface TaskSpendRow {
  readonly taskId: string;
  readonly purpose: string;
  readonly model: string;
  readonly costUsd: number;
  /** The calls that spent tokens at no price: the catalogue had none, so their cost is unknown. */
  readonly unpriced: number;
}

/** Calls with `called_at` in `[from, to)`. */
export interface CalledWindow {
  from: Date;
  to: Date;
}

/**
 * Drizzle queries of `runtime_model_calls`, the rows of the token ledger: one per finished model
 * call. Rows are only inserted and summed; they outlive the deletion of their task tree.
 */
export class RuntimeModelCallsRepository {
  constructor(private readonly db: Db) {}

  async insert(call: NewRuntimeModelCallRow): Promise<void> {
    await this.db.client.insert(runtimeModelCalls).values(call);
  }

  /** Cost and number of the owner's calls in the window; an empty window gives zeros. */
  async sumOwned(
    ownerId: string,
    window: CalledWindow,
  ): Promise<{ costUsd: string; calls: number } | undefined> {
    const [row] = await this.db.client
      .select({
        costUsd: sql<string>`coalesce(sum(${runtimeModelCalls.costUsd}), 0)`,
        calls: sql<number>`count(*)::int`,
      })
      .from(runtimeModelCalls)
      .where(ownedIn(ownerId, window));
    return row;
  }

  /** Cost of the owner's calls in the window by model; a model with no call in it is absent. */
  sumOwnedByModel(
    ownerId: string,
    window: CalledWindow,
  ): Promise<{ model: string; costUsd: string }[]> {
    return this.db.client
      .select({
        model: runtimeModelCalls.model,
        costUsd: sql<string>`sum(${runtimeModelCalls.costUsd})`,
      })
      .from(runtimeModelCalls)
      .where(ownedIn(ownerId, window))
      .groupBy(runtimeModelCalls.model);
  }

  /** Cost of the calls of every task with this `root_id`; a tree with no call gives zero. */
  async sumTree(rootId: string): Promise<string> {
    const [row] = await this.db.client
      .select({
        costUsd: sql<string>`coalesce(sum(${runtimeModelCalls.costUsd}), 0)`,
      })
      .from(runtimeModelCalls)
      .innerJoin(
        runtimeTasks,
        eq(runtimeTasks.taskId, runtimeModelCalls.taskId),
      )
      .where(eq(runtimeTasks.rootId, rootId));
    return row!.costUsd;
  }

  /** The calls of the given tasks in call order: their model, tokens and cost. */
  listTasks(taskIds: readonly string[]): Promise<ModelCallRow[]> {
    if (taskIds.length === 0) return Promise.resolve([]);
    return this.db.client
      .select({
        taskId: sql<string>`${runtimeModelCalls.taskId}`,
        model: runtimeModelCalls.model,
        inputTokens: runtimeModelCalls.inputTokens,
        outputTokens: runtimeModelCalls.outputTokens,
        cacheReadTokens: runtimeModelCalls.cacheReadTokens,
        cacheWriteTokens: runtimeModelCalls.cacheWriteTokens,
        costUsd: runtimeModelCalls.costUsd,
      })
      .from(runtimeModelCalls)
      .where(inArray(runtimeModelCalls.taskId, [...taskIds]))
      .orderBy(asc(runtimeModelCalls.calledAt));
  }

  /** Cost of the calls of each run with the subtree of its subagents; a run with no call is absent. */
  async sumRuns(
    runIds: readonly string[],
  ): Promise<{ runId: string; costUsd: string }[]> {
    if (runIds.length === 0) return [];
    const ids = sql.join(
      runIds.map((id) => sql`${id}::uuid`),
      sql`, `,
    );
    const result = await this.db.client.execute<{
      runId: string;
      costUsd: string;
    }>(sql`
      with recursive tree (task_id, run_id) as (
        select task_id, task_id from ${runtimeTasks} where task_id in (${ids})
        union all
        select child.task_id, tree.run_id
        from ${runtimeTasks} child join tree on child.parent_id = tree.task_id
      )
      select tree.run_id as "runId", sum(${runtimeModelCalls.costUsd})::text as "costUsd"
      from tree join ${runtimeModelCalls} on ${runtimeModelCalls.taskId} = tree.task_id
      group by tree.run_id`);
    return result.rows;
  }

  /** The calls of the given tasks by task, purpose and model. */
  async sumByPurpose(taskIds: readonly string[]): Promise<TaskSpendRow[]> {
    if (taskIds.length === 0) return [];
    return this.db.client
      .select({
        taskId: sql<string>`${runtimeModelCalls.taskId}`,
        purpose: runtimeModelCalls.purpose,
        model: runtimeModelCalls.model,
        costUsd: sql`sum(${runtimeModelCalls.costUsd})`.mapWith(Number),
        unpriced: sql<number>`(count(*) filter (where ${runtimeModelCalls.costUsd} = 0 and ${runtimeModelCalls.inputTokens} + ${runtimeModelCalls.outputTokens} > 0))::int`,
      })
      .from(runtimeModelCalls)
      .where(inArray(runtimeModelCalls.taskId, [...taskIds]))
      .groupBy(
        runtimeModelCalls.taskId,
        runtimeModelCalls.purpose,
        runtimeModelCalls.model,
      );
  }

  /** Cost of the calls of the given tasks; none gives zero. */
  async sumTasks(taskIds: readonly string[]): Promise<string> {
    if (taskIds.length === 0) return '0';
    const [row] = await this.db.client
      .select({
        costUsd: sql<string>`coalesce(sum(${runtimeModelCalls.costUsd}), 0)`,
      })
      .from(runtimeModelCalls)
      .where(inArray(runtimeModelCalls.taskId, [...taskIds]));
    return row!.costUsd;
  }
}

function ownedIn(ownerId: string, window: CalledWindow) {
  return and(
    eq(runtimeModelCalls.ownerId, ownerId),
    gte(runtimeModelCalls.calledAt, window.from),
    lt(runtimeModelCalls.calledAt, window.to),
  );
}
