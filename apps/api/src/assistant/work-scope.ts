import type { TreeTaskRow } from '@overture-os/db';

/** The tasks of one item of work. */
export interface WorkScope {
  /** The main agents: the roots of its conversations, or the latest run of an agent. */
  readonly leads: readonly TreeTaskRow[];
  /** The main agents with everything under them. */
  readonly tasks: readonly TreeTaskRow[];
  /** The earlier runs of the same assignment with everything under them. */
  readonly earlier: readonly TreeTaskRow[];
}

/** Whole conversations: each root leads its tree. */
export const conversationScope = (
  trees: readonly TreeTaskRow[],
): WorkScope => ({
  leads: trees.filter((task) => task.taskId === task.rootId),
  tasks: trees,
  earlier: [],
});

/** The tasks at `topIds` and under them; a tree is listed in creation order, so a parent stands before its child. */
export function subtrees(
  tree: readonly TreeTaskRow[],
  topIds: readonly string[],
): TreeTaskRow[] {
  const inside = new Set(topIds);
  return tree.filter((task) => {
    const isInside =
      inside.has(task.taskId) ||
      (task.parentId !== null && inside.has(task.parentId));

    if (isInside) inside.add(task.taskId);

    return isInside;
  });
}

/**
 * What the runs of one assignment share: the parent, its call and the description, as one call may start an agent for
 * each item of a list; `null` — no call started the task.
 */
const assignmentKey = ({
  parentId,
  startCallId,
  description,
}: TreeTaskRow): string | null =>
  startCallId === null
    ? null
    : JSON.stringify([parentId, startCallId, description]);

/**
 * The assignment the task `taskId` works for in the assistant's tree: any of its runs, or an agent under one, leads to
 * the latest run; `undefined` — the tree has no such task, or it is the root.
 */
export function assignmentScope(
  tree: readonly TreeTaskRow[],
  taskId: string,
): (WorkScope & { readonly leads: readonly [TreeTaskRow] }) | undefined {
  const runs = tree.filter((task) => task.parentId === task.rootId);

  const top = runs.find((run) =>
    subtrees(tree, [run.taskId]).some((task) => task.taskId === taskId),
  );

  if (top === undefined) return undefined;

  const key = assignmentKey(top);

  const sameAssignment = runs.filter(
    (run) => key !== null && assignmentKey(run) === key,
  );

  const lead = sameAssignment.at(-1);
  if (lead === undefined) return undefined;

  return {
    leads: [lead],
    tasks: subtrees(tree, [lead.taskId]),
    earlier: subtrees(
      tree,
      sameAssignment.slice(0, -1).map((run) => run.taskId),
    ),
  };
}

/** The work of several items as one, each task once. */
export function unitedScope(scopes: readonly WorkScope[]): WorkScope {
  const once = (tasks: readonly TreeTaskRow[]): TreeTaskRow[] => [
    ...new Map(tasks.map((task) => [task.taskId, task])).values(),
  ];

  return {
    leads: once(scopes.flatMap(({ leads }) => leads)),
    tasks: once(scopes.flatMap(({ tasks }) => tasks)),
    earlier: once(scopes.flatMap(({ earlier }) => earlier)),
  };
}

/** The main agents that are not roots: the assistant started them. */
export const agentsAmong = (leads: WorkScope['leads']): TreeTaskRow[] =>
  leads.filter(({ taskId, rootId }) => taskId !== rootId);

/** The directions of the work: the latest run of every assignment its main agents gave. */
export function directionsOf({ leads, tasks }: WorkScope): TreeTaskRow[] {
  const leadIds = new Set(leads.map(({ taskId }) => taskId));
  const latest = new Map<string, TreeTaskRow>();

  for (const task of tasks) {
    const key = assignmentKey(task);
    if (key !== null && task.parentId !== null && leadIds.has(task.parentId)) {
      latest.set(key, task);
    }
  }

  return [...latest.values()];
}
