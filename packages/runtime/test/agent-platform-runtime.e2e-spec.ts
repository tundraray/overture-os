// Child processes running the runtime from source over a real Postgres: a process that really dies
// between two writes. The test's own runtime creates the trees with workers off.

import { afterAll, describe, expect, it } from 'vitest';

import { newUser } from '@overture-os/db/testing';
import type { Task } from '@overture-os/runtime';

import { Children } from './support/runtimeChild';
import {
  EXTERNAL_NOTE,
  handlersFor,
  INTENT_NOTE,
  STEP_DONE,
  STEP_UNKNOWN,
  type ChildTypes,
} from './support/runtimeChildHandlers';
import {
  closeRuntimeDb,
  handlerRowsOf,
  inboxOf,
  recoveriesOf,
  statusesOf,
  type HandlerRow,
} from './support/runtimeDb';
import {
  createRuntimeHarness,
  type RuntimeHarness,
} from './support/runtimeHarness';
import { uniqueType } from './support/testHandlers';

/** Work interrupted by a restart resumes within 60 s: the harness timeout of the finish. */
const RESUME_TARGET_MS = 60_000;
const TEST_TIMEOUT_MS = 300_000;
/** `RUNTIME_MAX_RECOVERIES` of the kill-matrix settings (runtimeChild.ts). */
const MAX_RECOVERIES = 3;
/** Bound of the restart loops; each loop ends far earlier when the runtime is right. */
const MAX_STARTS = 10;

/** The message the test sends to C2 before the run. */
const NOTE_TO_READER = { text: 'hello C2' };

/**
 * The test process's own runtime: workers off, the tree's handler types registered only so that
 * `tasks.create` accepts them. It creates the trees, sends the messages, answers the questions.
 */
async function testRuntime(types: ChildTypes): Promise<RuntimeHarness> {
  const control = await createRuntimeHarness({
    handlers: [],
    config: { workers: false },
  });
  for (const handler of handlersFor(types, control.runtimeDb))
    control.handlers.register(handler);
  return control;
}

/** The tree of the reference run: P waits for C1 (writer, three steps) and C2 (reader, two steps). */
interface Tree {
  ownerId: string;
  parentId: string;
  writerId: string;
  readerId: string;
}

const treeTypes = (): Required<
  Pick<ChildTypes, 'parent' | 'writer' | 'reader'>
> => ({
  parent: uniqueType('e2e1-parent'),
  writer: uniqueType('e2e1-writer'),
  reader: uniqueType('e2e1-reader'),
});

/** Creates P, C1 and C2 in `queued` and sends C2 its message before any child runs. */
async function createTree(
  control: RuntimeHarness,
  types: ReturnType<typeof treeTypes>,
): Promise<Tree> {
  const ownerId = await newUser();
  const parentId = await control.tasks.create({
    type: types.parent,
    ownerId,
    input: { children: 2 },
  });
  const writerId = await control.tasks.create({
    type: types.writer,
    ownerId,
    input: { steps: 3 },
    parentId,
  });
  const readerId = await control.tasks.create({
    type: types.reader,
    ownerId,
    input: {},
    parentId,
  });
  await control.inbox.enqueue({
    recipientId: readerId,
    ownerId,
    kind: 'note',
    payload: NOTE_TO_READER,
  });
  return { ownerId, parentId, writerId, readerId };
}

type Role = 'parent' | 'writer' | 'reader';

const rolesOf = (tree: Tree): Record<Role, string> => ({
  parent: tree.parentId,
  writer: tree.writerId,
  reader: tree.readerId,
});

const isStepRow = (row: HandlerRow) => row.note?.startsWith('step:') ?? false;

/** Every task of the ids is `completed`. */
async function allCompleted(taskIds: readonly string[]): Promise<boolean> {
  const statuses = await statusesOf(taskIds);
  return taskIds.every((taskId) => statuses.get(taskId) === 'completed');
}

/** P's step rows (`children:<n>`): one per committed step of the parent. */
const isParentStepRow = (row: HandlerRow) =>
  row.note?.startsWith('children:') ?? false;

/** The end state of a tree, free of ids, comparable across runs. */
interface EndState {
  statuses: Record<Role, string>;
  /** Step numbers of the committed step rows of the handler table. */
  stepRows: { writer: number[]; reader: number[] };
  stepNo: { writer: number; reader: number };
  /** P's step rows are numbered 0 to its step number: no step written twice or skipped. */
  parentRowsMatchStepNo: boolean;
  recoveries: Record<Role, number>;
  readerInbox: {
    kind: string;
    payload: unknown;
    delivered: boolean;
  }[];
  /** P's notices by child, each with its status. */
  parentInbox: {
    kind: string;
    child: string;
    delivered: boolean;
    childStatus: unknown;
  }[];
}

/** Steps of the run flagged `resumedAfterLoss` in their committed rows. */
type Flagged = { role: Role; stepNo: number }[];

async function endStateOf(
  control: RuntimeHarness,
  tree: Tree,
): Promise<{ end: EndState; flagged: Flagged }> {
  const roles = rolesOf(tree);
  const ids = Object.values(roles);
  const roleOf = (taskId: string): string =>
    (Object.keys(roles) as Role[]).find((role) => roles[role] === taskId) ??
    taskId;
  const tasks = await control.tasks.listTree(tree.parentId, tree.ownerId);
  const task = (role: Role): Task => {
    const found = tasks.find((candidate) => candidate.taskId === roles[role]);
    if (!found) throw new Error(`Task ${role} is missing from the tree`);
    return found;
  };
  const handlerRows = await handlerRowsOf(ids);
  const stepRows = handlerRows.filter(isStepRow);
  const parentStepNos = handlerRows
    .filter((row) => row.taskId === tree.parentId && isParentStepRow(row))
    .map((row) => row.stepNo);
  const stepsOf = (role: Role) =>
    stepRows
      .filter((row) => row.taskId === roles[role])
      .map((row) => row.stepNo);
  const recoveries = await recoveriesOf(ids);
  const parentInbox = await inboxOf(tree.parentId);
  const readerInbox = await inboxOf(tree.readerId);

  const end: EndState = {
    statuses: {
      parent: task('parent').status,
      writer: task('writer').status,
      reader: task('reader').status,
    },
    stepRows: { writer: stepsOf('writer'), reader: stepsOf('reader') },
    stepNo: { writer: task('writer').stepNo, reader: task('reader').stepNo },
    parentRowsMatchStepNo:
      parentStepNos.join() ===
      Array.from(
        { length: task('parent').stepNo },
        (_, stepNo) => stepNo,
      ).join(),
    recoveries: {
      parent: recoveries.get(tree.parentId) ?? -1,
      writer: recoveries.get(tree.writerId) ?? -1,
      reader: recoveries.get(tree.readerId) ?? -1,
    },
    readerInbox: readerInbox.map(({ kind, payload, delivered }) => ({
      kind,
      payload,
      delivered,
    })),
    parentInbox: parentInbox
      .map((message) => {
        const notice = message.payload as { taskId: string; status?: unknown };
        return {
          kind: message.kind,
          child: roleOf(notice.taskId),
          delivered: message.delivered,
          childStatus: notice.status,
        };
      })
      .sort((left, right) => left.child.localeCompare(right.child)),
  };
  const flagged = stepRows
    .filter((row) => row.resumedAfterLoss)
    .map((row) => ({ role: roleOf(row.taskId) as Role, stepNo: row.stepNo }));
  return { end, flagged };
}

/** The reference end state (no crash), fixed by assertion; every kill row ends in it too. */
const REFERENCE_END: EndState = {
  statuses: { parent: 'completed', writer: 'completed', reader: 'completed' },
  stepRows: { writer: [0, 1, 2], reader: [0, 1] },
  stepNo: { writer: 3, reader: 2 },
  parentRowsMatchStepNo: true,
  recoveries: { parent: 0, writer: 0, reader: 0 },
  readerInbox: [
    {
      kind: 'note',
      payload: { text: 'hello C2' },
      delivered: true,
    },
  ],
  parentInbox: [
    {
      kind: 'child_finished',
      child: 'reader',
      delivered: true,
      childStatus: 'completed',
    },
    {
      kind: 'child_finished',
      child: 'writer',
      delivered: true,
      childStatus: 'completed',
    },
  ],
};

/** Starts a fresh child of every type of the tree and waits for the tree to complete. */
async function finishTree(
  children: Children,
  types: ReturnType<typeof treeTypes>,
  tree: Tree,
): Promise<void> {
  const fresh = await children.start({ types });
  await fresh.until(() => allCompleted(Object.values(rolesOf(tree))), {
    what: 'the tree to complete after the restart',
    timeoutMs: RESUME_TARGET_MS,
  });
  await fresh.stop();
}

/** Committed step rows of one task: step numbers of the commits that happened. */
async function stepRowsOf(taskId: string): Promise<number[]> {
  return (await handlerRowsOf([taskId]))
    .filter(isStepRow)
    .map((row) => row.stepNo);
}

async function statusOf(taskId: string): Promise<string | undefined> {
  return (await statusesOf([taskId])).get(taskId);
}

/** One row of the kill matrix: where the dying child exits and what it leaves. */
interface KillRow {
  name: string;
  /** `RUNTIME_CRASH_AT` of the dying child, which registers only C1's type. */
  crashAt: string;
  /** Then children die at the sweeper's requeue until C1 is requeued (the second kill). */
  thenSweeperKill: boolean;
  /** C1's committed step rows the dead child left. */
  leftRows: number[];
  /** C1's status the dead child left. */
  leftStatus: string;
  /** C1's step that was lost and redone, flagged `resumedAfterLoss`; `null` when none was lost. */
  lostStep: number | null;
}

// C1's handler passes each point once per step (`step.inside-commit`: once per commit try), so `:2`
// is C1's step 1. Its first message is the notice of its last step, step 2.
const KILL_ROWS: KillRow[] = [
  {
    name: 'after a guard write',
    crashAt: 'step.after-guard:2',
    thenSweeperKill: false,
    leftRows: [0],
    leftStatus: 'running',
    lostStep: 1,
  },
  // One row for a crash anywhere inside a commit transaction — the handler's writes, the delivery
  // marks, the notice to the parent and its wake-up roll back together.
  {
    name: 'inside the commit (handler rows written, delivery marks not yet)',
    crashAt: 'step.inside-commit:2',
    thenSweeperKill: false,
    leftRows: [0],
    leftStatus: 'running',
    lostStep: 1,
  },
  {
    name: 'after the commit, before its log records',
    crashAt: 'step.after-commit:2',
    thenSweeperKill: false,
    leftRows: [0, 1],
    leftStatus: 'queued',
    lostStep: null,
  },
  {
    name: "after the sweeper's requeue (second kill)",
    crashAt: 'step.after-claim:2',
    thenSweeperKill: true,
    leftRows: [0],
    leftStatus: 'running',
    lostStep: 1,
  },
];

/**
 * Kills children at the sweeper's requeue until C1 is no longer `running`: a child's sweeper may
 * first requeue a stale row of another run in the shared database and die on it.
 */
async function killAtSweeperRequeue(
  children: Children,
  types: ReturnType<typeof treeTypes>,
  tree: Tree,
): Promise<void> {
  for (let start = 0; start < MAX_STARTS; start += 1) {
    const dying = await children.start({
      types: { writer: types.writer },
      crashAt: 'sweeper.after-requeue',
    });
    await dying.crashed();
    if ((await statusOf(tree.writerId)) !== 'running') return;
  }
  throw new Error(`C1 was not requeued by ${MAX_STARTS} sweeper kills`);
}

afterAll(closeRuntimeDb);

describe('agent-platform / runtime - E2E (real Postgres, child processes)', () => {
  // Catches: a commit or recovery boundary that loses or repeats a step or a message across a kill.
  it.each(KILL_ROWS)(
    'E2E-1 kill $name: ends in the reference state with every step and message once',
    async (row) => {
      const types = treeTypes();
      const control = await testRuntime(types);
      const children = new Children();
      try {
        const tree = await createTree(control, types);

        // The dying child runs only C1, so `:n` counts C1's passes of the point.
        const dying = await children.start({
          types: { writer: types.writer },
          crashAt: row.crashAt,
        });
        await dying.crashed();
        // What the dead child left: a lost step has no row, a committed one has exactly one.
        expect(await stepRowsOf(tree.writerId)).toEqual(row.leftRows);
        expect(await statusOf(tree.writerId)).toBe(row.leftStatus);
        if (row.thenSweeperKill) {
          await killAtSweeperRequeue(children, types, tree);
          expect(await statusOf(tree.writerId)).toBe('queued');
          expect((await recoveriesOf([tree.writerId])).get(tree.writerId)).toBe(
            1,
          );
        }
        await finishTree(children, types, tree);

        const { end, flagged } = await endStateOf(control, tree);
        expect(end).toEqual(REFERENCE_END);
        expect(flagged).toEqual(
          row.lostStep === null
            ? []
            : [{ role: 'writer', stepNo: row.lostStep }],
        );
      } finally {
        await children.killAll();
        await control.close();
      }
    },
    TEST_TIMEOUT_MS,
  );

  // Catches: a redone step repeating its external action.
  it(
    "E2E-1 guard: after a kill between the intent and the step's commit the redone step sees the loss flag and the intent and does not repeat the external action",
    async () => {
      const types = treeTypes();
      const control = await testRuntime(types);
      const children = new Children();
      try {
        const tree = await createTree(control, types);
        const rowsOfWriter = async (note: string) =>
          (await handlerRowsOf([tree.writerId]))
            .filter((row) => row.note === note)
            .map((row) => row.stepNo);

        // C1's step 1: intent through `guard`, the external action, then the kill before the commit.
        const dying = await children.start({
          types: { writer: types.writer },
          crashAt: 'step.before-commit:2',
        });
        await dying.crashed();
        expect(await rowsOfWriter(INTENT_NOTE)).toEqual([0, 1]);
        expect(await rowsOfWriter(EXTERNAL_NOTE)).toEqual([0, 1]);
        expect(await stepRowsOf(tree.writerId)).toEqual([0]);

        await finishTree(children, types, tree);

        const stepRows = (await handlerRowsOf([tree.writerId]))
          .filter(isStepRow)
          .map(({ stepNo, resumedAfterLoss, note }) => ({
            stepNo,
            resumedAfterLoss,
            note,
          }));
        expect(stepRows).toEqual([
          { stepNo: 0, resumedAfterLoss: false, note: STEP_DONE },
          { stepNo: 1, resumedAfterLoss: true, note: STEP_UNKNOWN },
          { stepNo: 2, resumedAfterLoss: false, note: STEP_DONE },
        ]);
        // The action of step 1 happened once, in the dead process; the redone step found the intent.
        expect(await rowsOfWriter(EXTERNAL_NOTE)).toEqual([0, 1, 2]);
        expect(await rowsOfWriter(INTENT_NOTE)).toEqual([0, 1, 2]);
        expect((await endStateOf(control, tree)).end).toEqual(REFERENCE_END);
      } finally {
        await children.killAll();
        await control.close();
      }
    },
    TEST_TIMEOUT_MS,
  );

  // Catches: a step that kills its process requeued forever.
  it(
    'E2E-1 recovery exhausted: a step that kills its process every time fails the task with recovery_exhausted after the permitted losses and tells the parent once',
    async () => {
      const types = {
        parent: uniqueType('e2e1-parent'),
        writer: uniqueType('e2e1-killer'),
      };
      const control = await testRuntime(types);
      const children = new Children();
      try {
        const ownerId = await newUser();
        const parentId = await control.tasks.create({
          type: types.parent,
          ownerId,
          input: { children: 1 },
        });
        const killerId = await control.tasks.create({
          type: types.writer,
          ownerId,
          input: { steps: 3 },
          parentId,
        });

        // Each child dies at its first claim; once the sweeper has failed the task, a child no
        // longer claims it and lives.
        let crashes = 0;
        let failedWhileAlive = false;
        for (
          let start = 0;
          start < MAX_STARTS && !failedWhileAlive;
          start += 1
        ) {
          const child = await children.start({
            types: { writer: types.writer },
            crashAt: 'step.after-claim',
          });
          const end = await child.untilOrExit(
            async () => (await statusOf(killerId)) === 'failed',
            {
              what: 'its crash or the failure of the task',
              timeoutMs: RESUME_TARGET_MS,
            },
          );
          if (end === 'exited') {
            await child.crashed();
            crashes += 1;
          } else {
            await child.stop();
            failedWhileAlive = true;
          }
        }
        expect(failedWhileAlive).toBe(true);

        // A fresh child that does not crash lets P take the notice and leaves the task failed.
        const fresh = await children.start({ types });
        await fresh.until(() => allCompleted([parentId]), {
          what: 'the parent to complete',
          timeoutMs: RESUME_TARGET_MS,
        });
        await fresh.stop();

        // The step was lost `RUNTIME_MAX_RECOVERIES` times and requeued, then lost once more.
        expect(crashes).toBe(MAX_RECOVERIES + 1);
        const killer = await control.tasks.get(killerId, ownerId);
        expect(killer.status).toBe('failed');
        expect(killer.failure?.reason).toBe('recovery_exhausted');
        expect(killer.stepNo).toBe(0);
        expect(await stepRowsOf(killerId)).toEqual([]);
        const notices = (await inboxOf(parentId)).map((message) => ({
          kind: message.kind,
          child: (message.payload as { taskId?: unknown }).taskId,
          delivered: message.delivered,
          childStatus: (message.payload as { status?: unknown }).status,
        }));
        expect(notices).toEqual([
          {
            kind: 'child_finished',
            child: killerId,
            delivered: true,
            childStatus: 'failed',
          },
        ]);
        expect(await statusOf(parentId)).toBe('completed');
      } finally {
        await children.killAll();
        await control.close();
      }
    },
    TEST_TIMEOUT_MS,
  );
});
