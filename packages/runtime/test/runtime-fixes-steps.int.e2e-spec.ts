import { sql } from 'drizzle-orm';
import { afterAll, describe, expect, it } from 'vitest';
import { z } from 'zod';

import type { Db } from '@overture-os/db';
import { newUser, waitFor } from '@overture-os/db/testing';
import type {
  StepContext,
  StepResult,
  TaskInterruptHookInput,
} from '@overture-os/runtime';

import type { TaskHandler } from '../src/steps/step-contract';

import { closeRuntimeDb, handlerRowsOf } from './support/runtimeDb';
import {
  createRuntimeHarness,
  type RuntimeHarness,
} from './support/runtimeHarness';
import {
  createGateBook,
  DEAF_SIGNAL,
  HANDLER_ROWS_TABLE,
  uniqueType,
  writeHandlerRow,
} from './support/testHandlers';

const TEST_TIMEOUT_MS = 120_000;

/** The kind of the interrupt message the tests send. */
const INTERRUPT_KIND = 'test.interrupt';

/** The note of the row the hook writes in the interrupt's transaction. */
const HOOK_NOTE = 'interrupt-hook';

/** The note of the row a fenced step would write with its late result. */
const LATE_NOTE = 'late-step';

/** The task row and its interrupt messages as the transaction open where it is read sees them. */
interface TaskSeen {
  readonly attempt: number;
  readonly status: string;
  readonly interruptMessages: number;
}

async function taskSeen(db: Db, taskId: string): Promise<TaskSeen> {
  const { rows } = await db.client.execute<{
    attempt: number;
    status: string;
    interruptMessages: number;
  }>(sql`
    SELECT t.attempt, t.status,
           (SELECT count(*)::int FROM app.runtime_inbox i
             WHERE i.recipient_id = t.task_id AND i.kind = ${INTERRUPT_KIND}) AS "interruptMessages"
      FROM app.runtime_tasks t WHERE t.task_id = ${taskId}`);

  const [row] = rows;
  if (row === undefined) throw new Error(`task ${taskId} has no row`);

  return row;
}

/** Writes the hook's row in the transaction open where it is called. */
async function writeHookRow(db: Db, taskId: string): Promise<void> {
  await db.client.execute(sql`
    INSERT INTO ${sql.raw(HANDLER_ROWS_TABLE)} (task_id, step_no, attempt, resumed_after_loss, note)
    VALUES (${taskId}, 0, 0, false, ${HOOK_NOTE})`);
}

/**
 * A task whose first step holds at its gate deaf to its signal and then tries to complete with a row; a step
 * that got the interrupt message waits.
 */
function heldTaskHandler(
  type: string,
  gates: ReturnType<typeof createGateBook>,
): TaskHandler {
  return {
    type,
    inputSchema: z.record(z.string(), z.unknown()),
    async step(ctx: StepContext): Promise<StepResult> {
      if (ctx.messages.some((message) => message.kind === INTERRUPT_KIND)) {
        return { outcome: 'wait' };
      }

      await gates.of(ctx.taskId).pass(DEAF_SIGNAL);
      return {
        outcome: 'complete',
        result: { late: true },
        commit: writeHandlerRow(ctx, LATE_NOTE),
      };
    },
  };
}

/** Starts a held task and returns it with its attempt before the interrupt. */
async function heldTask(
  harness: RuntimeHarness,
  type: string,
  ownerId: string,
  gates: ReturnType<typeof createGateBook>,
): Promise<{ taskId: string; attemptBefore: number }> {
  const taskId = await harness.tasks.create({ type, ownerId, input: {} });
  await gates.of(taskId).reached;
  return {
    taskId,
    attemptBefore: (await taskSeen(harness.runtimeDb, taskId)).attempt,
  };
}

describe('runtime-fixes / steps - the interrupt hook of the runtime', () => {
  afterAll(closeRuntimeDb);

  it(
    'the interrupt hook runs after the fence in the interrupt transaction; a hook that throws rolls back only its writes and the interrupt commits; a second handler is refused',
    async () => {
      const ownerId = await newUser();

      // Row A - Given: a hook that reads the task row in its call and writes its own row; a task held in its step
      const orderingType = uniqueType('int4-ordering');
      const orderingGates = createGateBook();

      const ordering = await createRuntimeHarness({
        handlers: [heldTaskHandler(orderingType, orderingGates)],
      });

      const hookName = `test.int4-hook-${orderingType}`;
      const calls: { input: TaskInterruptHookInput; seen: TaskSeen }[] = [];

      ordering.interruptHooks.register(hookName, async (input) => {
        calls.push({
          input,
          seen: await taskSeen(ordering.runtimeDb, input.taskId),
        });

        await writeHookRow(ordering.runtimeDb, input.taskId);
      });

      let orderingTaskId: string | undefined;

      try {
        const { taskId, attemptBefore } = await heldTask(
          ordering,
          orderingType,
          ownerId,
          orderingGates,
        );

        orderingTaskId = taskId;

        // When: the task is interrupted
        await expect(
          ordering.tasks.interrupt(taskId, ownerId, {
            kind: INTERRUPT_KIND,
            payload: { by: 'test' },
          }),
        ).resolves.toBe('interrupted');

        // Then: the hook was called once with the task, inside the transaction after the fence and the message
        expect(calls).toEqual([
          {
            input: { taskId, rootId: taskId, ownerId, type: orderingType },
            seen: {
              attempt: attemptBefore + 1,
              status: 'queued',
              interruptMessages: 1,
            },
          },
        ]);

        // Then: its row is committed with the interrupt
        expect((await handlerRowsOf([taskId])).map((row) => row.note)).toEqual([
          HOOK_NOTE,
        ]);

        // When: the held step answers late; Then: the fence rejects it, and only the hook's row is there
        orderingGates.of(taskId).open();

        await waitFor(
          async () =>
            ordering.logs.filter(
              (record) =>
                record.message ===
                  'step result rejected: the attempt is no longer current' &&
                record.fields.taskId === taskId,
            ),
          (records) => records.length === 1,
          'the late step result to be rejected',
        );

        expect((await handlerRowsOf([taskId])).map((row) => row.note)).toEqual([
          HOOK_NOTE,
        ]);

        // Row C - When: a second hook is registered under another name; Then: it is refused, the first stays
        expect(() =>
          ordering.interruptHooks.register(
            `${hookName}-second`,
            async () => {},
          ),
        ).toThrow(/already registered/);

        expect(ordering.interruptHooks.current()?.name).toBe(hookName);
      } finally {
        if (orderingTaskId !== undefined) {
          orderingGates.of(orderingTaskId).open();
        }

        await ordering.close();
      }

      // Row B - Given: a hook that writes its row and then throws; a task held in its step
      const throwingType = uniqueType('int4-throwing');
      const throwingGates = createGateBook();

      const throwing = await createRuntimeHarness({
        handlers: [heldTaskHandler(throwingType, throwingGates)],
      });

      const throwingName = `test.int4-throwing-${throwingType}`;

      throwing.interruptHooks.register(throwingName, async (input) => {
        await writeHookRow(throwing.runtimeDb, input.taskId);
        throw new Error('the interrupt hook broke');
      });

      let throwingTaskId: string | undefined;

      try {
        const { taskId, attemptBefore } = await heldTask(
          throwing,
          throwingType,
          ownerId,
          throwingGates,
        );

        throwingTaskId = taskId;

        // When: the task is interrupted
        await expect(
          throwing.tasks.interrupt(taskId, ownerId, {
            kind: INTERRUPT_KIND,
            payload: { by: 'test' },
          }),
        ).resolves.toBe('interrupted');

        // Then: the interrupt committed (attempt raised, message queued), the hook's row rolled back
        const seen = await taskSeen(throwing.runtimeDb, taskId);
        expect(seen.attempt).toBe(attemptBefore + 1);
        expect(seen.interruptMessages).toBe(1);
        expect(await handlerRowsOf([taskId])).toEqual([]);

        // Then: one warn record names the hook and the task
        expect(
          throwing.logs
            .filter(
              (record) =>
                record.message ===
                'task interrupt hook failed; its writes rolled back',
            )
            .map((record) => ({
              level: record.level,
              hook: record.fields.hook,
              taskId: record.fields.taskId,
            })),
        ).toEqual([{ level: 'warn', hook: throwingName, taskId }]);
      } finally {
        if (throwingTaskId !== undefined) {
          throwingGates.of(throwingTaskId).open();
        }

        await throwing.close();
      }
    },
    TEST_TIMEOUT_MS,
  );
});
