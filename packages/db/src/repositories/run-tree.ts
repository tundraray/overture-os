import { sql, type SQL } from 'drizzle-orm';

import { runtimeTasks } from '../schema';

/**
 * The `with` clause of `tree (task_id, run_id)`: each of the runs and every task under it, with the run it belongs
 * to. `runIds` is not empty.
 */
export function runTree(runIds: readonly string[]): SQL {
  const ids = sql.join(
    runIds.map((id) => sql`${id}::uuid`),
    sql`, `,
  );

  return sql`with recursive tree (task_id, run_id) as (
        select task_id, task_id from ${runtimeTasks} where task_id in (${ids})
        union all
        select child.task_id, tree.run_id
        from ${runtimeTasks} child join tree on child.parent_id = tree.task_id
      )`;
}
