import { sql } from 'drizzle-orm';
import { z } from 'zod';

import type { Db } from '@overture-os/db';
import type { StepContext, StepResult } from '@overture-os/runtime';

import type { TaskHandler } from '../../src/steps/step-contract';

import {
  boundToDb,
  HANDLER_ROWS_TABLE,
  scriptedHandler,
  writeHandlerRow,
} from './testHandlers';

/**
 * Handlers of the task tree of the kill tests and of the on-demand measurements, shared by the
 * child process (which runs them) and the test process (which registers them, workers off, only to
 * create tasks of their types). Every row they write goes to {@link HANDLER_ROWS_TABLE}, told apart by `note`:
 *
 * - `step:<outcome>` — the step's own row, written in its commit: it exists exactly when the commit
 *   did. `<outcome>` is `done` or `unknown` (the redone step found its intent and skipped the action).
 * - `intent` — written through `guard` before the external action.
 * - `external` — written by the external-action double, in its own autocommit statement: the action
 *   happened, whatever became of the step.
 * - `holding` — written by a step of C1 that reached the place where it holds until its process is
 *   killed ({@link WriterHold}), in its own autocommit statement.
 * - `children:<n>` — the parent's step row: `n` child notices in that step.
 */

/** Variable of the child's environment naming the task types it registers (JSON of {@link ChildTypes}). */
export const CHILD_TYPES_ENV = 'E2E_CHILD_TYPES';

/** Where C1 holds until its process is killed: at `stepNo`, right after the row `after`. */
export interface WriterHold {
  stepNo: number;
  after: typeof INTENT_NOTE | typeof EXTERNAL_NOTE;
}

/** Task types a process registers, by role; an absent role is not registered. */
export interface ChildTypes {
  /** P: waits for `input.children` child notices, then completes. */
  parent?: string;
  /** C1: `input.steps` steps, each a guarded intent, the external action and a committed row. */
  writer?: string;
  /** The place where C1 holds; absent, it runs through. */
  writerHold?: WriterHold;
  /** C2: two steps, a committed row each. */
  reader?: string;
  /** A step that holds until its signal aborts (measurements). */
  hold?: string;
}

export const STEP_DONE = 'step:done';
export const STEP_UNKNOWN = 'step:unknown';
export const INTENT_NOTE = 'intent';
export const EXTERNAL_NOTE = 'external';
export const HOLDING_NOTE = 'holding';
const CHILDREN_NOTE_PREFIX = 'children:';

/** The external action of the guard row: one autocommit row per call, apart from the step. */
async function callExternalAction(db: Db, ctx: StepContext): Promise<void> {
  await db.client.execute(sql`
    INSERT INTO ${sql.raw(HANDLER_ROWS_TABLE)} (task_id, step_no, attempt, resumed_after_loss, note)
    SELECT task_id, ${ctx.stepNo}, attempt, ${ctx.resumedAfterLoss}, ${EXTERNAL_NOTE}
      FROM app.runtime_tasks WHERE task_id = ${ctx.taskId}`);
}

const ParentInputSchema = z.object({ children: z.number().int().min(1) });

/** P: each step records how many child notices it got; completes once all children reported. */
function parentHandler(type: string, db: Db): TaskHandler {
  return {
    type,
    inputSchema: ParentInputSchema,
    async step(ctx): Promise<StepResult> {
      const { children } = ParentInputSchema.parse(ctx.input);

      const notices = ctx.messages.filter(
        (message) => message.kind === 'child_finished',
      ).length;

      // Notices of earlier steps: only committed steps left a row.
      const { rows } = await db.client.execute<{ note: string }>(sql`
        SELECT note FROM ${sql.raw(HANDLER_ROWS_TABLE)}
         WHERE task_id = ${ctx.taskId} AND note LIKE ${`${CHILDREN_NOTE_PREFIX}%`}`);

      const earlier = rows.reduce(
        (sum, row) => sum + Number(row.note.slice(CHILDREN_NOTE_PREFIX.length)),
        0,
      );

      const commit = writeHandlerRow(ctx, `${CHILDREN_NOTE_PREFIX}${notices}`);
      return earlier + notices >= children
        ? { outcome: 'complete', result: { children }, commit }
        : { outcome: 'wait', commit };
    },
  };
}

/** Tells the test through a `holding` row that the step is here, then never goes on. */
async function holdUntilKilled(ctx: StepContext): Promise<void> {
  await writeHandlerRow(ctx, HOLDING_NOTE)();
  await new Promise<never>(() => undefined);
}

const WriterInputSchema = z.object({ steps: z.number().int().min(1) });

/**
 * C1: every step writes its intent through `guard`, calls the external action, and commits
 * its row. A step that finds its own intent — the previous attempt got that far and was lost — does
 * not call the action again and commits the outcome `unknown`.
 */
function writerHandler(
  type: string,
  db: Db,
  hold: WriterHold | undefined,
): TaskHandler {
  return {
    type,
    inputSchema: WriterInputSchema,
    async step(ctx): Promise<StepResult> {
      const { steps } = WriterInputSchema.parse(ctx.input);
      const holdAfter = hold?.stepNo === ctx.stepNo ? hold.after : undefined;

      const guarded = await ctx.guard(async () => {
        const { rows } = await db.client.execute(sql`
          SELECT 1 FROM ${sql.raw(HANDLER_ROWS_TABLE)}
           WHERE task_id = ${ctx.taskId} AND step_no = ${ctx.stepNo} AND note = ${INTENT_NOTE}`);

        if (rows.length > 0) return 'found' as const;

        await writeHandlerRow(ctx, INTENT_NOTE)();
        return 'written' as const;
      });

      if (guarded.outcome === 'fenced') {
        throw new Error(
          `Step ${ctx.stepNo} of ${ctx.taskId} was fenced at its intent`,
        );
      }
      if (holdAfter === INTENT_NOTE) await holdUntilKilled(ctx);
      if (guarded.value === 'written') await callExternalAction(db, ctx);
      if (holdAfter === EXTERNAL_NOTE) await holdUntilKilled(ctx);

      const commit = writeHandlerRow(
        ctx,
        guarded.value === 'found' ? STEP_UNKNOWN : STEP_DONE,
      );

      return ctx.stepNo >= steps - 1
        ? { outcome: 'complete', result: { steps }, commit }
        : { outcome: 'continue', commit };
    },
  };
}

/** C2: two steps; its first step receives the message the test sent before the run. */
function readerHandler(type: string): TaskHandler {
  return scriptedHandler({
    type,
    steps: [
      { outcome: 'continue' },
      { outcome: 'complete', result: { steps: 2 } },
    ],
    note: STEP_DONE,
  });
}

/** Resolves once `signal` aborts. */
function aborted(signal: AbortSignal): Promise<void> {
  return new Promise<void>((resolve) => {
    if (signal.aborted) {
      resolve();
      return;
    }

    signal.addEventListener('abort', () => resolve(), { once: true });
  });
}

/** Holds its step until the signal aborts; the late result is fenced. */
function holdHandler(type: string): TaskHandler {
  return {
    type,
    inputSchema: z.object({}),
    async step(ctx): Promise<StepResult> {
      await aborted(ctx.signal);
      return { outcome: 'wait' };
    },
  };
}

/** The handlers of the roles in `types`, bound to `db`: the `Db` of the runtime they register in. */
export function handlersFor(types: ChildTypes, db: Db): TaskHandler[] {
  const handlers: TaskHandler[] = [];
  if (types.parent) handlers.push(parentHandler(types.parent, db));
  if (types.writer) {
    handlers.push(writerHandler(types.writer, db, types.writerHold));
  }
  if (types.reader) handlers.push(readerHandler(types.reader));
  if (types.hold) handlers.push(holdHandler(types.hold));

  return handlers.map((handler) => boundToDb(handler, db));
}
