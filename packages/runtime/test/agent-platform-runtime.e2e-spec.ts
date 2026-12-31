// Child processes running the runtime from source over a real Postgres, killed while a step is at
// work. The test's own runtime creates the trees with workers off.

import { afterAll, describe, expect, it } from 'vitest';

import { newUser } from '@overture-os/db/testing';
import type { Task } from '@overture-os/runtime';

import { Children, type RuntimeChild } from './support/runtimeChild';
import {
  EXTERNAL_NOTE,
  handlersFor,
  HOLDING_NOTE,
  INTENT_NOTE,
  STEP_DONE,
  STEP_UNKNOWN,
  type ChildTypes,
  type WriterHold,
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
/** How long a child may take to bring a step to the place where it holds. */
const HOLD_MS = 60_000;
const TEST_TIMEOUT_MS = 300_000;
/** `RUNTIME_MAX_RECOVERIES` of a child (`TestChild`). */
const MAX_RECOVERIES = 3;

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

  for (const handler of handlersFor(types, control.runtimeDb)) {
    control.handlers.register(handler);
  }

  return control;
}

/** The tree of the kill tests: P waits for C1 (writer, three steps) and C2 (reader, two steps). */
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

async function endStateOf(
  control: RuntimeHarness,
  tree: Tree,
): Promise<EndState> {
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

  return {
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
}

/** The end state of a tree whose every step and message took effect once. */
const COMPLETE_END: EndState = {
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

/** Step numbers of the rows of one task with this note. */
async function stepsNoted(taskId: string, note: string): Promise<number[]> {
  return (await handlerRowsOf([taskId]))
    .filter((row) => row.note === note)
    .map((row) => row.stepNo);
}

/** Waits until steps of the task have held `times` times in all, then kills the child. */
async function killHolding(
  child: RuntimeChild,
  taskId: string,
  times: number,
): Promise<void> {
  await child.until(
    async () => (await stepsNoted(taskId, HOLDING_NOTE)).length === times,
    { what: `hold ${times} of task ${taskId}`, timeoutMs: HOLD_MS },
  );

  await child.kill();
}

/** Where C1's step 1 is when its process is killed, and the steps whose external action happened. */
interface KillRow {
  name: string;
  after: WriterHold['after'];
  /** When the process is dead. */
  actionsLeft: number[];
  /** When the tree is complete. */
  actionsAtEnd: number[];
}

const KILL_ROWS: KillRow[] = [
  {
    name: 'right after a guard transaction',
    after: INTENT_NOTE,
    actionsLeft: [0],
    actionsAtEnd: [0, 2],
  },
  {
    name: 'between the external action and the commit',
    after: EXTERNAL_NOTE,
    actionsLeft: [0, 1],
    actionsAtEnd: [0, 1, 2],
  },
];

afterAll(closeRuntimeDb);

describe('runtime killed at work and started again (real Postgres, child processes)', () => {
  // Catches: a recovery that loses or repeats a step, a message or a guarded write; a redone step
  // that repeats its external action.
  it.each(KILL_ROWS)(
    'killed $name: the lost step runs again and sees its guarded write, the committed step before it does not',
    async ({ after, actionsLeft, actionsAtEnd }) => {
      const types = treeTypes();
      const control = await testRuntime(types);
      const children = new Children();

      try {
        const tree = await createTree(control, types);

        const doomed = await children.start({
          types: { writer: types.writer, writerHold: { stepNo: 1, after } },
        });

        await killHolding(doomed, tree.writerId, 1);
        // Step 0 is committed; step 1 left only what it wrote outside its commit.
        expect(await stepRowsOf(tree.writerId)).toEqual([0]);
        expect(await statusOf(tree.writerId)).toBe('running');
        expect(await stepsNoted(tree.writerId, INTENT_NOTE)).toEqual([0, 1]);

        expect(await stepsNoted(tree.writerId, EXTERNAL_NOTE)).toEqual(
          actionsLeft,
        );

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

        expect(await stepsNoted(tree.writerId, INTENT_NOTE)).toEqual([0, 1, 2]);

        expect(await stepsNoted(tree.writerId, EXTERNAL_NOTE)).toEqual(
          actionsAtEnd,
        );

        expect(await endStateOf(control, tree)).toEqual(COMPLETE_END);
      } finally {
        await children.killAll();
        await control.close();
      }
    },
    TEST_TIMEOUT_MS,
  );

  // Catches: a step whose process dies every time requeued forever.
  it(
    'a step whose process is killed every time fails the task with recovery_exhausted after the permitted losses and tells the parent once',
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

        const writerId = await control.tasks.create({
          type: types.writer,
          ownerId,
          input: { steps: 3 },
          parentId,
        });

        // The step is lost and requeued `RUNTIME_MAX_RECOVERIES` times, then lost once more.
        for (let loss = 1; loss <= MAX_RECOVERIES + 1; loss += 1) {
          const doomed = await children.start({
            types: {
              writer: types.writer,
              writerHold: { stepNo: 0, after: INTENT_NOTE },
            },
          });

          await killHolding(doomed, writerId, loss);
        }

        // A child whose steps do not hold: it would complete the task if it claimed it once more.
        const fresh = await children.start({ types });

        await fresh.until(() => allCompleted([parentId]), {
          what: 'the parent to complete',
          timeoutMs: RESUME_TARGET_MS,
        });

        await fresh.stop();

        const writer = await control.tasks.get(writerId, ownerId);
        expect(writer.status).toBe('failed');
        expect(writer.failure?.reason).toBe('recovery_exhausted');
        expect(writer.stepNo).toBe(0);
        expect(await stepRowsOf(writerId)).toEqual([]);

        const notices = (await inboxOf(parentId)).map((message) => ({
          kind: message.kind,
          child: (message.payload as { taskId?: unknown }).taskId,
          delivered: message.delivered,
          childStatus: (message.payload as { status?: unknown }).status,
        }));

        expect(notices).toEqual([
          {
            kind: 'child_finished',
            child: writerId,
            delivered: true,
            childStatus: 'failed',
          },
        ]);
      } finally {
        await children.killAll();
        await control.close();
      }
    },
    TEST_TIMEOUT_MS,
  );
});
