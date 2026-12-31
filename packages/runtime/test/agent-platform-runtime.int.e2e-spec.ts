// The runtime in process over a real Postgres, with scripted test handlers. Each test has its own
// owner and task types, so it reads only its own tree.

import { randomUUID } from 'node:crypto';
import { and, asc, eq } from 'drizzle-orm';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';

import { runtimeModelCalls, runtimeTasks } from '@overture-os/db';
import { newUser, waitFor } from '@overture-os/db/testing';
import {
  QUESTION_TASK_TYPE,
  RuntimeError,
  type StepContext,
  type StepResult,
} from '@overture-os/runtime';

import type { NewMessage } from '../src/messaging/inbox';
import type { GuardResult, TaskHandler } from '../src/steps/step-contract';

import {
  closeRuntimeDb,
  handlerRowsOf,
  inboxOf,
  rowVersionsOf,
  statusesOf,
} from './support/runtimeDb';
import {
  createRuntimeHarness,
  TEST_MODEL_ONE,
  TEST_MODEL_ONE_PRICE,
  TEST_MODEL_TWO,
  TEST_MODEL_TWO_PRICE,
  type RuntimeHarness,
} from './support/runtimeHarness';
import {
  createGate,
  createGateBook,
  DEAF_SIGNAL,
  scriptedHandler,
  uniqueType,
  writeHandlerRow,
  type Gate,
  type StepView,
} from './support/testHandlers';

/** Bound of one in-process test; the rows settle far sooner. */
const TEST_TIMEOUT_MS = 60_000;

/** A parent that only waits for messages: the test reads its inbox. */
const waitingParent = (type: string) =>
  scriptedHandler({ type, steps: [{ outcome: 'wait' }] });

/** The runtime's end notices in the parent's inbox, delivered or not. */
async function childFinishedOf(parentId: string) {
  const messages = await inboxOf(parentId);
  return messages.filter((message) => message.kind === 'child_finished');
}

/** A user's message of kind `note` to the owner's task, without `revive`. */
function note(
  recipientId: string,
  ownerId: string,
  payload: unknown,
): NewMessage {
  return { recipientId, ownerId, kind: 'note', payload };
}

/** The stored question task the asker asked; throws before it asked. */
async function questionOf(harness: RuntimeHarness, askerId: string) {
  const [row] = await harness.db
    .select({
      taskId: runtimeTasks.taskId,
      status: runtimeTasks.status,
      waitReason: runtimeTasks.waitReason,
      input: runtimeTasks.input,
      result: runtimeTasks.result,
    })
    .from(runtimeTasks)
    .where(
      and(
        eq(runtimeTasks.parentId, askerId),
        eq(runtimeTasks.type, QUESTION_TASK_TYPE),
      ),
    );

  if (!row) throw new Error(`Task ${askerId} asked no question`);

  return row;
}

/** Every ledger row of the owner as stored. */
function ledgerRowsOf(harness: RuntimeHarness, ownerId: string) {
  return harness.db
    .select()
    .from(runtimeModelCalls)
    .where(eq(runtimeModelCalls.ownerId, ownerId));
}

/** Bound of a test that repeats a race; each iteration settles in well under a second. */
const RACE_TIMEOUT_MS = 300_000;
/** Iterations of a race, each with a fresh task or tree. */
const RACE_ITERATIONS = 100;

/** Any JSON object as input. */
const anyInput = z.record(z.string(), z.unknown());

/** An operation's answer: its value, or the code of the runtime's refusal. */
type Answer = { value: unknown } | { code: string };

async function answerOf(call: () => Promise<unknown>): Promise<Answer> {
  try {
    return { value: await call() };
  } catch (error) {
    if (error instanceof RuntimeError) return { code: error.code };

    throw error;
  }
}

/** What the cut-off step of the interrupt test did after its command, and what the steps after it saw. */
interface CutOffProbe {
  intent?: GuardResult<void>;
  signal?: AbortSignal;
  lateGuard?: GuardResult<void>;
  later: {
    stepNo: number;
    resumedAfterLoss: boolean;
    messages: { kind: string; payload: unknown }[];
  }[];
}

/**
 * The first call writes a guarded intent row and records a model call, then holds at
 * `held` deaf to its signal; let go, it calls `guard` again and returns `continue` with a commit
 * row. Every later call holds at `next` and returns `wait` with a commit row.
 */
function cutOffHandler(options: {
  type: string;
  held: Gate;
  next: Gate;
  probe: CutOffProbe;
  recordCall: (taskId: string) => Promise<unknown>;
}): TaskHandler {
  const { type, held, next, probe, recordCall } = options;
  let calls = 0;
  return {
    type,
    inputSchema: anyInput,
    async step(ctx: StepContext): Promise<StepResult> {
      calls += 1;

      if (calls > 1) {
        probe.later.push({
          stepNo: ctx.stepNo,
          resumedAfterLoss: ctx.resumedAfterLoss,
          messages: ctx.messages.map(({ kind, payload }) => ({
            kind,
            payload,
          })),
        });

        await next.pass(ctx.signal);
        return { outcome: 'wait', commit: writeHandlerRow(ctx, 'commit') };
      }

      probe.intent = await ctx.guard(writeHandlerRow(ctx, 'intent'));
      await recordCall(ctx.taskId);
      probe.signal = ctx.signal;
      await held.pass(DEAF_SIGNAL);
      probe.lateGuard = await ctx.guard(writeHandlerRow(ctx, 'late-guard'));
      return {
        outcome: 'continue',
        commit: writeHandlerRow(ctx, 'late-commit'),
      };
    },
  };
}

/** A tree with a root, its open question and a child. */
interface OwnedTree {
  rootId: string;
  childId: string;
  questionId: string;
  childType: string;
}

/**
 * Every operation that names a task, as `ownerId` calls it: the operation, the id of the tree it is
 * aimed at, and the call for any id.
 */
function callsBy(
  harness: RuntimeHarness,
  ownerId: string,
  tree: OwnedTree,
): [string, string, (id: string) => Promise<unknown>][] {
  const { rootId, childId, questionId, childType } = tree;
  return [
    ['tasks.get of the root', rootId, (id) => harness.tasks.get(id, ownerId)],
    ['tasks.get of the child', childId, (id) => harness.tasks.get(id, ownerId)],
    ['tasks.listTree', rootId, (id) => harness.tasks.listTree(id, ownerId)],
    [
      'tasks.create under the root',
      rootId,
      (id) =>
        harness.tasks.create({
          type: childType,
          ownerId,
          input: {},
          parentId: id,
        }),
    ],
    [
      'tasks.interrupt',
      childId,
      (id) =>
        harness.tasks.interrupt(id, ownerId, { kind: 'note', payload: {} }),
    ],
    ['tasks.stop', childId, (id) => harness.tasks.stop(id, ownerId)],
    ['tasks.deleteTree', rootId, (id) => harness.tasks.deleteTree(id, ownerId)],
    [
      'inbox.enqueue with revive',
      rootId,
      (id) =>
        harness.inbox.enqueue({
          ...note(id, ownerId, { n: 2 }),
          revive: true,
        }),
    ],
    [
      'tasks.answer',
      questionId,
      (id) => harness.tasks.answer(id, ownerId, { approved: false }),
    ],
  ];
}

describe('runtime: integration (in-process runtime + real Postgres)', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  afterAll(closeRuntimeDb);

  // Catches: a child's notification reviving a stopped or completed parent; a revive message not queueing it.
  it(
    "a child's finish notification does not revive a stopped or completed parent; a message with revive does",
    async () => {
      const ownerId = await newUser();
      const parentType = uniqueType('int2d-parent');
      const heldChildType = uniqueType('int2d-held-child');
      const finishingType = uniqueType('int2d-finishing');
      const lateChildType = uniqueType('int2d-late-child');
      const heldChild = createGate();
      const parentLastStep = createGate();
      const childLastStep = createGate();
      const seen: StepView[] = [];

      const harness = await createRuntimeHarness({
        handlers: [
          waitingParent(parentType),
          scriptedHandler({
            type: heldChildType,
            steps: [{ outcome: 'continue', gate: heldChild }],
          }),
          scriptedHandler({
            type: finishingType,
            seen,
            steps: [
              {
                outcome: 'complete',
                result: { parent: 'done' },
                gate: parentLastStep,
              },
              { outcome: 'wait' },
            ],
          }),
          scriptedHandler({
            type: lateChildType,
            steps: [
              {
                outcome: 'complete',
                result: { child: 'done' },
                gate: childLastStep,
              },
            ],
          }),
        ],
        config: { concurrency: 4 },
      });

      try {
        const stoppedParentId = await harness.tasks.create({
          type: parentType,
          ownerId,
          input: {},
        });

        const stoppedChildId = await harness.tasks.create({
          type: heldChildType,
          ownerId,
          input: {},
          parentId: stoppedParentId,
        });

        await heldChild.reached;

        const stoppedIds = await harness.tasks.stop(stoppedParentId, ownerId);

        expect(stoppedIds).toEqual([stoppedParentId, stoppedChildId]);

        expect(await harness.tasks.get(stoppedParentId, ownerId)).toMatchObject(
          {
            status: 'stopped',
            waitReason: null,
          },
        );

        expect(
          (await inboxOf(stoppedParentId)).map((message) => [
            message.kind,
            message.revive,
            message.delivered,
            message.payload,
          ]),
        ).toEqual([
          [
            'child_finished',
            false,
            false,
            {
              taskId: stoppedChildId,
              status: 'stopped',
              durationMs: expect.any(Number),
            },
          ],
        ]);

        const completedParentId = await harness.tasks.create({
          type: finishingType,
          ownerId,
          input: {},
        });

        await parentLastStep.reached;

        const lateChildId = await harness.tasks.create({
          type: lateChildType,
          ownerId,
          input: {},
          parentId: completedParentId,
        });

        await childLastStep.reached;
        parentLastStep.open();

        await waitFor(
          () => statusesOf([completedParentId]),
          (statuses) => statuses.get(completedParentId) === 'completed',
          'the parent to complete',
        );

        childLastStep.open();

        await waitFor(
          () => statusesOf([lateChildId]),
          (statuses) => statuses.get(lateChildId) === 'completed',
          'the child to complete',
        );

        expect(
          await harness.tasks.get(completedParentId, ownerId),
        ).toMatchObject({
          status: 'completed',
          result: { parent: 'done' },
        });

        expect(
          (await inboxOf(completedParentId)).map((message) => [
            message.kind,
            message.revive,
            message.delivered,
            message.payload,
          ]),
        ).toEqual([
          [
            'child_finished',
            false,
            false,
            {
              taskId: lateChildId,
              status: 'completed',
              result: { child: 'done' },
              durationMs: expect.any(Number),
            },
          ],
        ]);

        // With the workers paused, a message with revive is sent to the completed parent
        await harness.stop();

        await harness.inbox.enqueue({
          ...note(completedParentId, ownerId, { n: 1 }),
          revive: true,
        });

        // The same task is queued with its result cleared; its next step gets both in order
        expect(
          await harness.tasks.get(completedParentId, ownerId),
        ).toMatchObject({ status: 'queued', stepNo: 1, result: null });

        harness.start();

        await waitFor(
          () => statusesOf([completedParentId]),
          (statuses) =>
            statuses.get(completedParentId) === 'waiting' && seen.length === 2,
          'the revived step to commit',
        );

        expect(seen[1].messages.map((message) => message.kind)).toEqual([
          'child_finished',
          'note',
        ]);

        expect(
          (await inboxOf(completedParentId)).map((message) => [
            message.kind,
            message.revive,
            message.delivered,
          ]),
        ).toEqual([
          ['child_finished', false, true],
          ['note', true, true],
        ]);
      } finally {
        await harness.close();
      }
    },
    TEST_TIMEOUT_MS,
  );

  // Catches: a waiting task left over a pending message; a message delivered twice or out of order.
  it(
    'messages racing the end of a step and an interrupt, 100 times, never leave a waiting task over a pending message and never deliver twice or out of order',
    async () => {
      const ownerId = await newUser();
      const type = uniqueType('int2e');
      const senders = 8;
      const messagesPerSender = 3;
      const firstSteps = createGateBook();

      const racingWaiter: TaskHandler = {
        type,
        inputSchema: anyInput,
        async step(ctx) {
          if (ctx.stepNo === 0) {
            await firstSteps.of(ctx.taskId).pass(ctx.signal);
          }

          return { outcome: 'wait', commit: writeHandlerRow(ctx, null) };
        },
      };

      const harness = await createRuntimeHarness({ handlers: [racingWaiter] });

      try {
        for (let iteration = 0; iteration < RACE_ITERATIONS; iteration += 1) {
          const at = `iteration ${iteration}`;

          const taskId = await harness.tasks.create({
            type,
            ownerId,
            input: {},
          });

          const gate = firstSteps.of(taskId);
          await gate.reached;

          gate.open();

          const interrupting = harness.tasks.interrupt(taskId, ownerId, {
            kind: 'note',
            payload: { interrupt: true },
          });

          await Promise.all(
            Array.from({ length: senders }, async (_, sender) => {
              for (let n = 0; n < messagesPerSender; n += 1) {
                await harness.inbox.enqueue(
                  note(taskId, ownerId, { sender, n }),
                );
              }
            }),
          );

          expect(await interrupting, at).toBe('interrupted');

          const settled = await waitFor(
            () => harness.tasks.get(taskId, ownerId),
            (task) => task.status === 'waiting',
            `the task to wait again (${at})`,
          );

          expect(settled.waitReason, at).toBe('messages');

          expect(await harness.inbox.listPending(taskId, ownerId), at).toEqual(
            [],
          );

          const messages = await inboxOf(taskId);

          expect(
            messages.filter((message) => !message.delivered),
            at,
          ).toEqual([]);

          const deliveredAt = messages.map((message) =>
            Number(message.deliveredAt),
          );

          expect(deliveredAt, at).toEqual(
            [...deliveredAt].sort((left, right) => left - right),
          );

          for (let sender = 0; sender < senders; sender += 1) {
            expect(
              messages
                .map(
                  (message) =>
                    message.payload as { sender?: number; n?: number },
                )
                .filter((payload) => payload.sender === sender)
                .map((payload) => payload.n),
              `${at}, sender ${sender}`,
            ).toEqual([0, 1, 2]);
          }

          // each message is named by exactly one committed delivery
          const deliveredIds = harness.logs
            .filter(
              (record) =>
                record.message === 'step committed' &&
                record.fields.taskId === taskId,
            )
            .flatMap((record) =>
              (record.fields.deliveredMessages as { messageId: string }[]).map(
                (message) => message.messageId,
              ),
            );

          expect([...deliveredIds].sort(), at).toEqual(
            messages.map((message) => message.messageId).sort(),
          );

          // each step number was committed once: the cut-off attempt's late commit was refused
          const rows = await handlerRowsOf([taskId]);

          expect(
            rows.map((row) => row.stepNo),
            at,
          ).toEqual(rows.map((_, stepNo) => stepNo));
        }
      } finally {
        await harness.close();
      }
    },
    RACE_TIMEOUT_MS,
  );

  // Catches: a revive message lost by the step that completes the task, or the parent not told.
  it(
    'a revive message that arrives during the step that completes the task notifies the parent once and queues the same task again with both messages in order',
    async () => {
      const ownerId = await newUser();
      const parentType = uniqueType('int2f-parent');
      const childType = uniqueType('int2f-child');
      const lastStep = createGate();
      const nextStep = createGate();
      const seen: StepView[] = [];

      const harness = await createRuntimeHarness({
        handlers: [
          waitingParent(parentType),
          scriptedHandler({
            type: childType,
            seen,
            steps: [
              { outcome: 'complete', result: { answer: 1 }, gate: lastStep },
              { outcome: 'wait', gate: nextStep },
            ],
          }),
        ],
      });

      try {
        const parentId = await harness.tasks.create({
          type: parentType,
          ownerId,
          input: {},
        });

        const childId = await harness.tasks.create({
          type: childType,
          ownerId,
          input: {},
          parentId,
        });

        await lastStep.reached;

        await harness.inbox.enqueue(note(childId, ownerId, { n: 1 }));

        await harness.inbox.enqueue({
          ...note(childId, ownerId, { n: 2 }),
          revive: true,
        });

        lastStep.open();
        await nextStep.reached;

        expect(
          harness.logs
            .filter(
              (record) =>
                record.message === 'task ended' &&
                record.fields.taskId === childId,
            )
            .map((record) => record.fields),
        ).toEqual([
          expect.objectContaining({ to: 'completed', revived: true }),
        ]);

        expect(await harness.tasks.get(childId, ownerId)).toMatchObject({
          taskId: childId,
          status: 'running',
          stepNo: 1,
          result: null,
        });

        expect(
          (await harness.tasks.listTree(parentId, ownerId)).map(
            (task) => task.taskId,
          ),
        ).toEqual([parentId, childId]);

        nextStep.open();

        await waitFor(
          () => statusesOf([childId]),
          (statuses) => statuses.get(childId) === 'waiting',
          'the revived step to commit',
        );

        expect(seen[1].messages.map((message) => message.payload)).toEqual([
          { n: 1 },
          { n: 2 },
        ]);

        expect(
          (await inboxOf(childId)).map((message) => [
            message.payload,
            message.revive,
          ]),
        ).toEqual([
          [{ n: 1 }, false],
          [{ n: 2 }, true],
        ]);

        expect(seen[1].messages[1].seq).toBeGreaterThan(
          seen[1].messages[0].seq,
        );

        const notices = await childFinishedOf(parentId);
        expect(notices).toHaveLength(1);

        expect(notices[0].payload).toMatchObject({
          taskId: childId,
          status: 'completed',
          result: { answer: 1 },
        });
      } finally {
        await harness.close();
      }
    },
    TEST_TIMEOUT_MS,
  );

  // Catches: the late result of a cut-off step applied over the interrupt.
  it(
    'interrupting a running step with a message changes the status in the command, refuses the late result, keeps intent and ledger rows, and the next step gets the message without the loss flag',
    async () => {
      const ownerId = await newUser();
      const type = uniqueType('int3a');
      const held = createGate();
      const next = createGate();
      const probe: CutOffProbe = { later: [] };
      let harness: RuntimeHarness | undefined;

      const handler = cutOffHandler({
        type,
        held,
        next,
        probe,
        // 1000 input + 200 output tokens on model one: 0.002 USD (by hand)
        recordCall: async (taskId) =>
          harness?.ledger.record({
            ownerId,
            taskId,
            model: TEST_MODEL_ONE,
            price: TEST_MODEL_ONE_PRICE,
            usage: {
              inputTokens: 1000,
              outputTokens: 200,
              cacheReadTokens: 0,
              cacheWriteTokens: 0,
            },
            purpose: 'turn',
          }),
      });

      const message = {
        kind: 'note',
        payload: { text: 'change course' },
      };

      try {
        harness = await createRuntimeHarness({
          handlers: [handler],
          config: { concurrency: 1 },
        });

        const runtime = harness;
        const taskId = await runtime.tasks.create({ type, ownerId, input: {} });
        await held.reached;

        const answer = await runtime.tasks.interrupt(taskId, ownerId, message);

        expect(answer).toBe('interrupted');

        expect(await runtime.tasks.get(taskId, ownerId)).toMatchObject({
          status: 'queued',
          waitReason: null,
          stepNo: 0,
        });

        expect(
          (await runtime.inbox.listPending(taskId, ownerId)).map(
            (pending) => pending.payload,
          ),
        ).toEqual([{ text: 'change course' }]);

        const signalReason = await waitFor(
          async (): Promise<unknown> =>
            probe.signal?.aborted === true ? probe.signal.reason : undefined,
          (reason) => reason !== undefined,
          'the held step to get its signal',
        );

        expect(signalReason).toBe('interrupted');

        held.open();
        await next.reached;

        expect(probe.intent).toMatchObject({ outcome: 'committed' });
        expect(probe.lateGuard).toEqual({ outcome: 'fenced' });

        const intentRow = {
          taskId,
          stepNo: 0,
          attempt: 1,
          resumedAfterLoss: false,
          note: 'intent',
        };

        expect(await handlerRowsOf([taskId])).toEqual([intentRow]);

        expect(await runtime.tasks.get(taskId, ownerId)).toMatchObject({
          status: 'running',
          stepNo: 0,
        });

        expect(
          (await inboxOf(taskId)).map((stored) => stored.delivered),
        ).toEqual([false]);

        expect(
          (await ledgerRowsOf(runtime, ownerId)).map((row) => [
            row.taskId,
            row.model,
            row.costUsd,
          ]),
        ).toEqual([[taskId, TEST_MODEL_ONE, 0.002]]);

        // the next step carries the message; an interrupt is no lost step
        expect(probe.later).toEqual([
          {
            stepNo: 0,
            resumedAfterLoss: false,
            messages: [
              {
                kind: 'note',
                payload: { text: 'change course' },
              },
            ],
          },
        ]);

        next.open();

        await waitFor(
          () => statusesOf([taskId]),
          (statuses) => statuses.get(taskId) === 'waiting',
          'the next step to commit',
        );

        expect(await handlerRowsOf([taskId])).toEqual([
          intentRow,
          {
            taskId,
            stepNo: 0,
            attempt: 3,
            resumedAfterLoss: false,
            note: 'commit',
          },
        ]);

        expect(
          (await inboxOf(taskId)).map((stored) => stored.delivered),
        ).toEqual([true]);
      } finally {
        held.open();
        next.open();
        await harness?.close();
      }
    },
    TEST_TIMEOUT_MS,
  );

  // Catches: a stop leaving a descendant or a question unfinished, or telling the parent twice or never.
  it(
    'stopping a child closes it, its question and its grandchild, tells the parent once, and leaves the parent running',
    async () => {
      const ownerId = await newUser();
      const parentType = uniqueType('int3b-parent');
      const childType = uniqueType('int3b-child');
      const grandchildType = uniqueType('int3b-grandchild');
      const parentNext = createGate();
      const grandchildHeld = createGate();
      const seenByParent: StepView[] = [];

      const handlers = [
        scriptedHandler({
          type: parentType,
          seen: seenByParent,
          steps: [{ outcome: 'wait' }, { outcome: 'wait', gate: parentNext }],
        }),
        scriptedHandler({
          type: childType,
          steps: [
            {
              outcome: 'ask',
              kind: 'approve',
              payload: { question: 'go on?' },
            },
          ],
        }),
        scriptedHandler({
          type: grandchildType,
          steps: [{ outcome: 'continue', gate: grandchildHeld, deaf: true }],
        }),
      ];

      const first = await createRuntimeHarness({ handlers });

      try {
        const parentId = await first.tasks.create({
          type: parentType,
          ownerId,
          input: {},
        });

        const childId = await first.tasks.create({
          type: childType,
          ownerId,
          input: {},
          parentId,
        });

        await waitFor(
          () => first.tasks.listTree(parentId, ownerId),
          (tree) =>
            tree.map((task) => task.waitReason).join() ===
            ['messages', 'children', 'human'].join(),
          'the parent to wait for messages and the child for its question',
        );

        const grandchildId = await first.tasks.create({
          type: grandchildType,
          ownerId,
          input: {},
          parentId: childId,
        });

        await grandchildHeld.reached;
        const question = await questionOf(first, childId);

        const stoppedIds = await first.tasks.stop(childId, ownerId);

        expect(stoppedIds[0]).toBe(childId);

        expect([...stoppedIds].sort()).toEqual(
          [childId, question.taskId, grandchildId].sort(),
        );

        const statuses = await statusesOf([
          parentId,
          childId,
          question.taskId,
          grandchildId,
        ]);

        expect([
          statuses.get(childId),
          statuses.get(question.taskId),
          statuses.get(grandchildId),
        ]).toEqual(['stopped', 'stopped', 'stopped']);

        expect(['queued', 'running']).toContain(statuses.get(parentId));

        const stoppedNotice = {
          taskId: childId,
          status: 'stopped',
          durationMs: expect.any(Number),
        };

        expect(
          (await childFinishedOf(parentId)).map((notice) => notice.payload),
        ).toEqual([stoppedNotice]);

        grandchildHeld.open();

        await waitFor(
          async () =>
            first.logs.find(
              (record) =>
                record.fields.taskId === grandchildId &&
                record.message ===
                  'step result rejected: the attempt is no longer current',
            ),
          (record) => record !== undefined,
          'the late result of the grandchild to be refused',
        );

        expect(await handlerRowsOf([grandchildId])).toEqual([]);

        expect((await statusesOf([grandchildId])).get(grandchildId)).toBe(
          'stopped',
        );

        parentNext.open();

        await waitFor(
          () => statusesOf([parentId]),
          (current) =>
            current.get(parentId) === 'waiting' && seenByParent.length === 2,
          "the parent's next step to commit",
        );

        expect(
          seenByParent[1].messages.map((seen) => [seen.kind, seen.payload]),
        ).toEqual([['child_finished', stoppedNotice]]);

        const claimsOf = (taskId: string) =>
          first.logs.filter(
            (record) =>
              record.message === 'step started' &&
              record.fields.taskId === taskId,
          ).length;

        expect([claimsOf(childId), claimsOf(grandchildId)]).toEqual([1, 1]);
        const after = await statusesOf([childId, grandchildId]);

        expect([after.get(childId), after.get(grandchildId)]).toEqual([
          'stopped',
          'stopped',
        ]);
      } finally {
        parentNext.open();
        grandchildHeld.open();
        await first.close();
      }
    },
    TEST_TIMEOUT_MS,
  );

  // Catches: a child created between the stop's tree read and its commit running under a stopped parent.
  it(
    'stop racing a spawn and a create never leaves an unfinished task in the tree and answers PARENT_FINISHED to the loser',
    async () => {
      const ownerId = await newUser();
      const parentType = uniqueType('int3c-parent');
      const childType = uniqueType('int3c-child');
      const spawnSteps = createGateBook();

      const spawningParent: TaskHandler = {
        type: parentType,
        inputSchema: anyInput,
        async step(ctx) {
          await spawnSteps.of(ctx.taskId).pass(ctx.signal);
          return {
            outcome: 'wait',
            commit: async (effects) => {
              await effects.spawn({ type: childType, input: {} });
              await writeHandlerRow(ctx, 'spawned')();
            },
          };
        },
      };

      const handlers = [
        spawningParent,
        scriptedHandler({ type: childType, steps: [{ outcome: 'wait' }] }),
      ];

      const first = await createRuntimeHarness({ handlers });

      try {
        for (let iteration = 0; iteration < RACE_ITERATIONS; iteration += 1) {
          const at = `iteration ${iteration}`;

          const parentId = await first.tasks.create({
            type: parentType,
            ownerId,
            input: {},
          });

          const gate = spawnSteps.of(parentId);
          await gate.reached;

          gate.open();

          const [stoppedIds, created] = await Promise.all([
            first.tasks.stop(parentId, ownerId),
            answerOf(() =>
              first.tasks.create({
                type: childType,
                ownerId,
                input: {},
                parentId,
              }),
            ),
          ]);

          const tree = await first.tasks.listTree(parentId, ownerId);

          expect(
            tree
              .filter((task) => task.status !== 'stopped')
              .map((task) => task.taskId),
            at,
          ).toEqual([]);

          expect(stoppedIds[0], at).toBe(parentId);

          expect([...stoppedIds].sort(), at).toEqual(
            tree.map((task) => task.taskId).sort(),
          );

          // the create either won and its child is in the tree, or lost and wrote nothing
          const spawned = (await handlerRowsOf([parentId])).length;
          const createdId = 'value' in created ? created.value : undefined;
          if (createdId === undefined) {
            expect(created, at).toEqual({ code: 'PARENT_FINISHED' });
          } else {
            expect(
              tree.map((task) => task.taskId),
              at,
            ).toContain(createdId);
          }

          expect(tree, at).toHaveLength(
            1 + spawned + (createdId === undefined ? 0 : 1),
          );
        }
      } finally {
        await first.close();
      }
    },
    RACE_TIMEOUT_MS,
  );

  // Catches: an operation that finds a task by id alone, so another user reads or changes it.
  it(
    "every runtime operation called as another owner answers exactly as for a missing object and changes none of the owner's rows",
    async () => {
      const ownerA = await newUser();
      const ownerB = await newUser();
      const rootType = uniqueType('int4-root');
      const childType = uniqueType('int4-child');

      const harness = await createRuntimeHarness({
        handlers: [
          scriptedHandler({
            type: rootType,
            steps: [
              {
                outcome: 'ask',
                kind: 'approve',
                payload: { question: 'go?' },
              },
            ],
          }),
          scriptedHandler({ type: childType, steps: [{ outcome: 'wait' }] }),
        ],
      });

      try {
        const rootId = await harness.tasks.create({
          type: rootType,
          ownerId: ownerA,
          input: {},
        });

        await waitFor(
          () => harness.tasks.get(rootId, ownerA),
          (task) => task.waitReason === 'children',
          'the root to wait for its question',
        );

        const childId = await harness.tasks.create({
          type: childType,
          ownerId: ownerA,
          input: {},
          parentId: rootId,
        });

        await waitFor(
          () => harness.tasks.get(childId, ownerA),
          (task) => task.waitReason === 'messages',
          'the child to wait for messages',
        );

        await harness.inbox.enqueue(note(rootId, ownerA, { n: 1 }));
        await harness.stop();
        const question = await questionOf(harness, rootId);
        expect(question.status).toBe('waiting');
        expect(await harness.inbox.listPending(rootId, ownerA)).toHaveLength(1);
        const before = await rowVersionsOf(rootId);

        expect(new Set(before.map((row) => row.table))).toEqual(
          new Set(['tasks', 'inbox']),
        );

        const missingId = randomUUID();
        const notFound = { code: 'TASK_NOT_FOUND' };
        const none = { value: [] };

        const calls = callsBy(harness, ownerB, {
          rootId,
          childId,
          questionId: question.taskId,
          childType,
        });

        calls.push([
          'inbox.listPending',
          rootId,
          (id) => harness.inbox.listPending(id, ownerB),
        ]);

        for (const [operation, ownedId, call] of calls) {
          const expected = ['tasks.listTree', 'inbox.listPending'].includes(
            operation,
          )
            ? none
            : notFound;

          const foreign = await answerOf(() => call(ownedId));
          const missing = await answerOf(() => call(missingId));

          expect({ operation, foreign, missing }).toEqual({
            operation,
            foreign: expected,
            missing: expected,
          });
        }

        expect(await rowVersionsOf(rootId)).toEqual(before);

        expect(
          (await harness.tasks.listTree(rootId, ownerA)).map(
            (task) => task.taskId,
          ),
        ).toEqual([rootId, question.taskId, childId]);

        expect(
          await harness.tasks.answer(question.taskId, ownerA, {
            approved: true,
          }),
        ).toBe('answered');
      } finally {
        await harness.close();
      }
    },
    TEST_TIMEOUT_MS,
  );

  // Catches: a month spend that takes a boundary second or another owner's calls.
  it(
    "the month spend is the owner's own sum for the UTC month, excluding the boundary seconds on either side and other owners",
    async () => {
      const ownerA = await newUser();
      const ownerB = await newUser();

      const harness = await createRuntimeHarness({
        handlers: [],
        startWorkers: false,
      });

      // 1000 input + 200 output tokens: 0.002 USD on model one, 0.006 USD on model two (by hand)
      const usage = {
        inputTokens: 1000,
        outputTokens: 200,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
      };

      const one = { model: TEST_MODEL_ONE, price: TEST_MODEL_ONE_PRICE };
      const two = { model: TEST_MODEL_TWO, price: TEST_MODEL_TWO_PRICE };

      const calls = [
        { ownerId: ownerA, ...one, at: '2026-10-31T23:59:59Z' },
        { ownerId: ownerA, ...one, at: '2026-11-01T00:00:00Z' },
        { ownerId: ownerA, ...two, at: '2026-11-30T23:59:59Z' },
        { ownerId: ownerA, ...two, at: '2026-12-01T00:00:00Z' },
        { ownerId: ownerB, ...two, at: '2026-11-15T12:00:00Z' },
      ];

      try {
        for (const { at, ...call } of calls) {
          vi.setSystemTime(at);
          await harness.ledger.record({ ...call, usage, purpose: 'turn' });
        }

        expect(await harness.ledger.monthSpend(ownerA, '2026-11')).toEqual({
          costUsd: 0.008,
          calls: 2,
        });

        expect(await harness.ledger.monthSpend(ownerA, '2026-10')).toEqual({
          costUsd: 0.002,
          calls: 1,
        });

        expect(await harness.ledger.monthSpend(ownerA, '2026-12')).toEqual({
          costUsd: 0.006,
          calls: 1,
        });

        expect(await harness.ledger.monthSpend(ownerB, '2026-11')).toEqual({
          costUsd: 0.006,
          calls: 1,
        });

        expect(await harness.ledger.monthSpend(ownerA, '2026-09')).toEqual({
          costUsd: 0,
          calls: 0,
        });

        expect(
          await harness.ledger.monthSpendByModel(ownerA, '2026-11'),
        ).toEqual(
          new Map([
            [TEST_MODEL_ONE, 0.002],
            [TEST_MODEL_TWO, 0.006],
          ]),
        );

        expect(
          await harness.ledger.monthSpendByModel(ownerA, '2026-09'),
        ).toEqual(new Map());

        expect(
          await harness.ledger.monthSpendByModel(ownerB, '2026-11'),
        ).toEqual(new Map([[TEST_MODEL_TWO, 0.006]]));
      } finally {
        await harness.close();
      }
    },
    TEST_TIMEOUT_MS,
  );

  // Catches: a deletion that loses ledger rows or leaves the tree reachable to its owner; a row without its tokens or with another model's price.
  it(
    'deleting the task tree keeps its rows marked deleted, answers as missing to its own owner, and leaves the ledger and the month spend unchanged',
    async () => {
      const ownerId = await newUser();
      const rootType = uniqueType('int5d-root');
      const childType = uniqueType('int5d-child');
      const calledAt = new Date('2026-11-14T10:00:00Z');
      vi.setSystemTime(calledAt);

      const harness = await createRuntimeHarness({
        handlers: [
          scriptedHandler({
            type: rootType,
            steps: [
              {
                outcome: 'ask',
                kind: 'approve',
                payload: { question: 'go?' },
              },
            ],
          }),
          scriptedHandler({ type: childType, steps: [{ outcome: 'wait' }] }),
        ],
      });

      try {
        const rootId = await harness.tasks.create({
          type: rootType,
          ownerId,
          input: {},
        });

        await waitFor(
          () => harness.tasks.get(rootId, ownerId),
          (task) => task.waitReason === 'children',
          'the root to wait for its question',
        );

        const childId = await harness.tasks.create({
          type: childType,
          ownerId,
          input: {},
          parentId: rootId,
        });

        await waitFor(
          () => harness.tasks.get(childId, ownerId),
          (task) => task.waitReason === 'messages',
          'the child to wait for messages',
        );

        await harness.inbox.enqueue(note(rootId, ownerId, { n: 1 }));
        const question = await questionOf(harness, rootId);

        // By hand: 1000*1 + 100*1.25 + 100*0.125 + 200*5 = 2137.5 micro-USD on model one,
        // 1000*3 + 100*3.75 + 100*0.375 + 200*15 = 6412.5 micro-USD on model two
        const usage = {
          inputTokens: 1200,
          outputTokens: 200,
          cacheReadTokens: 100,
          cacheWriteTokens: 100,
        };

        const one = await harness.ledger.record({
          ownerId,
          taskId: rootId,
          model: TEST_MODEL_ONE,
          price: TEST_MODEL_ONE_PRICE,
          usage,
          purpose: 'turn',
        });

        const two = await harness.ledger.record({
          ownerId,
          taskId: childId,
          model: TEST_MODEL_TWO,
          price: TEST_MODEL_TWO_PRICE,
          usage,
          purpose: 'turn',
        });

        expect(await harness.ledger.monthSpend(ownerId, '2026-11')).toEqual({
          costUsd: 0.00855,
          calls: 2,
        });

        await harness.tasks.deleteTree(rootId, ownerId);

        expect(
          await harness.db
            .select({
              taskId: runtimeTasks.taskId,
              status: runtimeTasks.status,
              deletedAt: runtimeTasks.deletedAt,
            })
            .from(runtimeTasks)
            .where(eq(runtimeTasks.rootId, rootId))
            .orderBy(asc(runtimeTasks.createdSeq)),
        ).toEqual([
          { taskId: rootId, status: 'stopped', deletedAt: expect.any(Date) },
          {
            taskId: question.taskId,
            status: 'stopped',
            deletedAt: expect.any(Date),
          },
          { taskId: childId, status: 'stopped', deletedAt: expect.any(Date) },
        ]);

        expect(
          (await inboxOf(rootId)).map((message) => [
            message.kind,
            message.delivered,
          ]),
        ).toEqual([
          ['note', false],
          ['child_finished', false],
          ['child_finished', false],
        ]);

        const before = await rowVersionsOf(rootId);
        const missingId = randomUUID();
        const notFound = { code: 'TASK_NOT_FOUND' };

        for (const [operation, deletedId, call] of callsBy(harness, ownerId, {
          rootId,
          childId,
          questionId: question.taskId,
          childType,
        })) {
          const expected =
            operation === 'tasks.listTree' ? { value: [] } : notFound;

          const deleted = await answerOf(() => call(deletedId));
          const missing = await answerOf(() => call(missingId));

          expect({ operation, deleted, missing }).toEqual({
            operation,
            deleted: expected,
            missing: expected,
          });
        }

        expect(await rowVersionsOf(rootId)).toEqual(before);

        expect(await statusesOf([rootId])).toEqual(
          new Map([[rootId, 'stopped']]),
        );

        const rows = await ledgerRowsOf(harness, ownerId);
        const recorded = { ownerId, ...usage, purpose: 'turn', calledAt };

        expect(rows).toEqual(
          expect.arrayContaining([
            {
              ...recorded,
              callId: one.callId,
              taskId: rootId,
              model: TEST_MODEL_ONE,
              costUsd: 0.0021375,
            },
            {
              ...recorded,
              callId: two.callId,
              taskId: childId,
              model: TEST_MODEL_TWO,
              costUsd: 0.0064125,
            },
          ]),
        );

        expect(rows).toHaveLength(2);
        expect(one.callId).not.toBe(two.callId);

        expect(await harness.ledger.monthSpend(ownerId, '2026-11')).toEqual({
          costUsd: 0.00855,
          calls: 2,
        });
      } finally {
        await harness.close();
      }
    },
    TEST_TIMEOUT_MS,
  );
});
