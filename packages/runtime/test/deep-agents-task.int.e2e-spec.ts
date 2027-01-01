import { afterAll, describe, expect, it } from 'vitest';
import { z } from 'zod';

import { CHILD_FINISHED_KIND } from '@overture-os/contracts';
import { newUser, waitFor } from '@overture-os/db/testing';
import type { StepResult } from '@overture-os/runtime';

import type { TaskHandler } from '../src/steps/step-contract';

import { childRowsOf, closeRuntimeDb, statusesOf } from './support/runtimeDb';
import {
  createRuntimeHarness,
  type RuntimeHarness,
} from './support/runtimeHarness';
import {
  awaitingParentHandler,
  createGateBook,
  uniqueType,
  type GateBook,
  type StepView,
} from './support/testHandlers';

const TEST_TIMEOUT_MS = 60_000;

/** The failure of the child that fails. */
const FAILURE = { reason: 'model_error', message: 'provider answered 500' };

/** Log records of a repeated transaction: the engine's deadlock retry and the step commit's own. */
const RETRY_MESSAGES = new Set([
  'engine transaction deadlocked; repeating it',
  'step commit transaction failed',
]);

const ChildInputSchema = z.object({
  item: z.number().int(),
  fail: z.boolean().optional(),
});

/** An awaited child: holds at its own gate, then completes with its item or fails with {@link FAILURE}. */
function childHandler(type: string, gates: GateBook): TaskHandler {
  return {
    type,
    inputSchema: ChildInputSchema,
    async step(ctx): Promise<StepResult> {
      const { item, fail } = ChildInputSchema.parse(ctx.input);
      await gates.of(ctx.taskId).pass(ctx.signal);
      return fail
        ? { outcome: 'fail', ...FAILURE }
        : { outcome: 'complete', result: { item } };
    },
  };
}

const wokenSteps = (seen: readonly StepView[]) =>
  seen.filter((view) => view.stepNo > 0);

async function parentState(
  harness: RuntimeHarness,
  parentId: string,
  ownerId: string,
) {
  const task = await harness.tasks.get(parentId, ownerId);
  return { status: task.status, waitReason: task.waitReason };
}

describe('awaited children (in-process runtime + real Postgres)', () => {
  afterAll(closeRuntimeDb);

  it(
    'one of three awaited children ends, then the other two at once: the parent is queued once, after both, and its step gets three child_finished',
    async () => {
      const parentType = uniqueType('uc1a-parent');
      const childType = uniqueType('uc1a-child');
      const gates = createGateBook();
      const seen: StepView[] = [];
      const spawned = new Map<number, string[]>();

      const harness = await createRuntimeHarness({
        config: { concurrency: 4, dbPoolMax: 6 },
        handlers: [
          awaitingParentHandler({
            type: parentType,
            groups: [
              [0, 1, 2].map((item) => ({ type: childType, input: { item } })),
            ],
            seen,
            spawned,
          }),
          childHandler(childType, gates),
        ],
      });

      try {
        const ownerId = await newUser();

        const parentId = await harness.tasks.create({
          type: parentType,
          ownerId,
          input: {},
        });

        const [first, second, third] = await waitFor(
          async () => spawned.get(0) ?? [],
          (ids) => ids.length === 3,
          'the awaited children',
        );

        await Promise.all(
          [first, second, third].map((id) => gates.of(id).reached),
        );

        expect(await parentState(harness, parentId, ownerId)).toEqual({
          status: 'waiting',
          waitReason: 'messages',
        });

        // Children spawned in one commit are listed in the order they were spawned.
        expect(
          (await harness.tasks.listTree(parentId, ownerId)).map(
            (task) => task.taskId,
          ),
        ).toEqual([parentId, first, second, third]);

        // Each child carries the parent's `step_no` after the commit that created it.
        expect(
          (await childRowsOf(parentId)).map((row) => row.awaitedStep),
        ).toEqual([1, 1, 1]);

        gates.of(first).open();

        await waitFor(
          () => statusesOf([first]),
          (statuses) => statuses.get(first) === 'completed',
          'the first child to complete',
        );

        // A `completed` end while two awaited children run: nothing wakes the parent.
        expect(await parentState(harness, parentId, ownerId)).toEqual({
          status: 'waiting',
          waitReason: 'messages',
        });

        expect(wokenSteps(seen)).toEqual([]);

        // The last two end at once: each counts the other after taking the parent's row, so exactly one wakes it.
        gates.of(second).open();
        gates.of(third).open();

        await waitFor(
          () => parentState(harness, parentId, ownerId),
          (state) => state.status === 'waiting' && wokenSteps(seen).length > 0,
          'the woken parent to commit its step',
        );

        const woken = wokenSteps(seen);
        expect(woken).toHaveLength(1);

        expect(woken[0].messages.map((message) => message.kind)).toEqual([
          CHILD_FINISHED_KIND,
          CHILD_FINISHED_KIND,
          CHILD_FINISHED_KIND,
        ]);

        expect(
          woken[0].messages.map(
            (message) => (message.payload as { taskId: string }).taskId,
          ),
        ).toEqual(expect.arrayContaining([first, second, third]));

        // The payload by the contract: no step count, the result of a completed child.
        expect(
          woken[0].messages.find(
            (message) =>
              (message.payload as { taskId: string }).taskId === third,
          )?.payload,
        ).toEqual({
          taskId: third,
          status: 'completed',
          result: { item: 2 },
          durationMs: expect.any(Number),
        });

        expect(
          harness.logs.filter((record) => RETRY_MESSAGES.has(record.message)),
        ).toEqual([]);
      } finally {
        await harness.close();
      }
    },
    TEST_TIMEOUT_MS,
  );

  // Catches: the end of one child that came during the parent's own step keeping the parent awake, or lost with that step.
  it(
    'one of two awaited children ends while the parent works on a message: the parent waits again, and the last end wakes it once with both',
    async () => {
      const parentType = uniqueType('mid-step-parent');
      const childType = uniqueType('mid-step-child');
      const gates = createGateBook();
      const seen: StepView[] = [];
      const spawned = new Map<number, string[]>();

      const parent = awaitingParentHandler({
        type: parentType,
        groups: [[0, 1].map((item) => ({ type: childType, input: { item } }))],
        seen,
        spawned,
      });

      const harness = await createRuntimeHarness({
        config: { concurrency: 4, dbPoolMax: 6 },
        handlers: [
          {
            ...parent,
            async step(ctx) {
              if (ctx.stepNo === 1) await gates.of('message').pass(ctx.signal);

              return parent.step(ctx);
            },
          },
          childHandler(childType, gates),
        ],
      });

      try {
        const ownerId = await newUser();

        const parentId = await harness.tasks.create({
          type: parentType,
          ownerId,
          input: {},
        });

        const [first, last] = await waitFor(
          async () => spawned.get(0) ?? [],
          (ids) => ids.length === 2,
          'the awaited children',
        );

        await harness.inbox.enqueue({
          recipientId: parentId,
          ownerId,
          kind: 'note',
          payload: {},
        });

        await gates.of('message').reached;
        gates.of(first).open();

        await waitFor(
          () => statusesOf([first]),
          (statuses) => statuses.get(first) === 'completed',
          'the first child to complete',
        );

        gates.of('message').open();

        await waitFor(
          () => parentState(harness, parentId, ownerId),
          (state) => state.status === 'waiting',
          'the parent to wait again',
        );

        expect(wokenSteps(seen)).toHaveLength(1);
        gates.of(last).open();

        const views = await waitFor(
          async () => wokenSteps(seen),
          (steps) => steps.length > 1,
          'the parent to be woken by the last child',
        );

        expect(
          views.map(({ messages }) =>
            messages.map(
              ({ payload }) => (payload as { taskId?: string }).taskId,
            ),
          ),
        ).toEqual([[undefined], [first, last]]);
      } finally {
        await harness.close();
      }
    },
    TEST_TIMEOUT_MS,
  );

  it(
    'a child fails at once with the end of another: one wake-up right after the failure, no child row written by it, no repeated transaction; the last end of the old group wakes the parent while its new group works',
    async () => {
      const parentType = uniqueType('uc1b-parent');
      const childType = uniqueType('uc1b-child');
      const gates = createGateBook();
      const seen: StepView[] = [];
      const spawned = new Map<number, string[]>();

      const harness = await createRuntimeHarness({
        config: { concurrency: 5, dbPoolMax: 7 },
        handlers: [
          awaitingParentHandler({
            type: parentType,
            groups: [
              [
                { type: childType, input: { item: 0 } },
                { type: childType, input: { item: 1, fail: true } },
                { type: childType, input: { item: 2 } },
              ],
              [{ type: childType, input: { item: 3 } }],
            ],
            seen,
            spawned,
          }),
          childHandler(childType, gates),
        ],
      });

      try {
        const ownerId = await newUser();

        const parentId = await harness.tasks.create({
          type: parentType,
          ownerId,
          input: {},
        });

        const [first, failing, third] = await waitFor(
          async () => spawned.get(0) ?? [],
          (ids) => ids.length === 3,
          'the awaited children',
        );

        await Promise.all(
          [first, failing, third].map((id) => gates.of(id).reached),
        );

        expect(await parentState(harness, parentId, ownerId)).toEqual({
          status: 'waiting',
          waitReason: 'messages',
        });

        const thirdBefore = (await childRowsOf(parentId)).find(
          (row) => row.taskId === third,
        );

        gates.of(first).open();
        gates.of(failing).open();

        const [woken] = await waitFor(
          async () => wokenSteps(seen),
          (views) => views.length > 0,
          'the parent to be woken',
        );

        // The woken step creates the new group and waits for it.
        const [newChild] = await waitFor(
          async () => spawned.get(1) ?? [],
          (ids) => ids.length === 1,
          'the new group',
        );

        await gates.of(newChild).reached;

        expect(await parentState(harness, parentId, ownerId)).toEqual({
          status: 'waiting',
          waitReason: 'messages',
        });

        // The step got the failure with its reason and text.
        expect(
          woken.messages.find(
            (message) =>
              message.kind === CHILD_FINISHED_KIND &&
              (message.payload as { taskId: string }).taskId === failing,
          )?.payload,
        ).toEqual({
          taskId: failing,
          status: 'failed',
          failure: FAILURE,
          durationMs: expect.any(Number),
        });

        // The wake-up wrote no child row: the third child, still running, is the row it was.
        const rows = await childRowsOf(parentId);
        expect(rows.find((row) => row.taskId === third)).toEqual(thirdBefore);
        expect(rows.map((row) => row.awaitedStep)).toEqual([1, 1, 1, 2]);

        // The old group has nobody left at work, so its last end wakes the parent, whose new child works on.
        gates.of(third).open();

        const [, last] = await waitFor(
          async () => wokenSteps(seen),
          (views) => views.length === 2,
          'the parent to be woken by the last end of the old group',
        );

        expect(
          last.messages.map(
            (message) => (message.payload as { taskId: string }).taskId,
          ),
        ).toEqual([third]);

        expect(
          harness.logs.filter((record) => RETRY_MESSAGES.has(record.message)),
        ).toEqual([]);
      } finally {
        await harness.close();
      }
    },
    TEST_TIMEOUT_MS,
  );
});
