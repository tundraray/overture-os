import { sql } from 'drizzle-orm';
import { afterAll, describe, expect, it } from 'vitest';
import { z } from 'zod';

import type { Db } from '@overture-os/db';
import { newUser } from '@overture-os/db/testing';
import type { StepContext, StepResult } from '@overture-os/runtime';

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
  readonly interruptMessages: number;
}

async function taskSeen(db: Db, taskId: string): Promise<TaskSeen> {
  const { rows } = await db.client.execute<{
    attempt: number;
    interruptMessages: number;
  }>(sql`
    SELECT t.attempt,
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

describe('the interrupt hook of the runtime', () => {
  afterAll(closeRuntimeDb);

  it(
    'an interrupt hook that throws rolls back only its writes and the interrupt commits',
    async () => {
      const ownerId = await newUser();

      // Given: a hook that writes its row and then throws; a task held in its step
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
