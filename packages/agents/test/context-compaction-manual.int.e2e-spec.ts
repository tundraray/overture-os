import { and, eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';

import {
  createLatch,
  createLibraryDouble,
  createScriptedModel,
  modelError,
  scriptedSummary,
} from '@overture-os/agents/testing';
import { runtimeInbox } from '@overture-os/db';
import { newUser, waitFor } from '@overture-os/db/testing';

import {
  closeAll,
  createAgentsHarness,
  historyLines,
  historyOf,
  setRootRecord,
  testRecord,
  waitForTaskStatus,
  ZOMBIE_RUNTIME,
  type AgentsHarness,
} from './support/agentsHarness';

/** Bound of one in-process test; the rows settle far sooner. */
const TEST_TIMEOUT_MS = 120_000;

/** The `compact` messages ever written to the root's queue, delivered or not. */
async function compactMessages(
  harness: AgentsHarness,
  rootId: string,
): Promise<{ delivered: boolean }[]> {
  const rows = await harness.db
    .select({ deliveredAt: runtimeInbox.deliveredAt })
    .from(runtimeInbox)
    .where(
      and(
        eq(runtimeInbox.recipientId, rootId),
        eq(runtimeInbox.kind, 'compact'),
      ),
    );

  return rows.map((row) => ({ delivered: row.deliveredAt !== null }));
}

/** The `compaction:` lines of the root's history. */
async function compactionLines(
  harness: AgentsHarness,
  rootId: string,
  ownerId: string,
): Promise<string[]> {
  return historyLines(await historyOf(harness, rootId, ownerId)).filter(
    (line) => line.startsWith('compaction: '),
  );
}

describe('context-compaction / manual compaction - agents integration', () => {
  it(
    'two commands at once give one compaction, a command without a new answer is refused and leaves nothing in the queue, and a new answer allows the next',
    async () => {
      const ownerId = await newUser();
      const agent = 'manual-compaction int-1';
      const firstSummary = scriptedSummary('the first talk');
      const secondSummary = scriptedSummary('the second talk');
      const model = createScriptedModel();

      const script = model.script({ agent }, [
        { text: 'First answer.' },
        { text: firstSummary },
        { text: 'Second answer.' },
        { text: secondSummary },
      ]);

      const harness = await createAgentsHarness({
        model,
        access: {},
        root: testRecord(agent),
      });

      try {
        const { agentId } = await harness.sessions.start({
          ownerId,
          prompt: 'INT-1: talk, then compact',
          description: 'manually compacted agent',
        });

        await waitForTaskStatus(harness, agentId, ownerId, 'waiting');
        const compact = () => harness.sessions.compact({ agentId, ownerId });

        // When: two commands arrive together
        const together = await Promise.allSettled([compact(), compact()]);

        // Then: one accepted, one refused; one compaction call and one `compact` row
        expect(together.map((outcome) => outcome.status).sort()).toEqual([
          'fulfilled',
          'rejected',
        ]);

        const refused = together.find(
          (outcome): outcome is PromiseRejectedResult =>
            outcome.status === 'rejected',
        );

        expect(refused?.reason).toMatchObject({
          code: 'COMPACT_NOT_AVAILABLE',
        });

        await script.called(2);

        await waitFor(
          () => compactionLines(harness, agentId, ownerId),
          (lines) => lines.length === 1,
          'the first manual compaction',
        );

        await waitForTaskStatus(harness, agentId, ownerId, 'waiting');

        expect(await compactMessages(harness, agentId)).toEqual([
          { delivered: true },
        ]);

        // When: a third command with no answer since the compaction
        // Then: refused, no row in the queue, no model call
        await expect(compact()).rejects.toMatchObject({
          code: 'COMPACT_NOT_AVAILABLE',
        });

        expect(await compactMessages(harness, agentId)).toEqual([
          { delivered: true },
        ]);

        expect(script.calls).toHaveLength(2);

        // When: a new message gets its answer, and the command comes again
        await harness.sessions.send({
          agentId,
          ownerId,
          text: 'INT-1: one more question',
        });

        await script.called(3);
        await waitForTaskStatus(harness, agentId, ownerId, 'waiting');
        await compact();

        // Then: a second compaction
        await waitFor(
          () => compactionLines(harness, agentId, ownerId),
          (lines) => lines.length === 2,
          'the second manual compaction',
        );

        expect(await compactionLines(harness, agentId, ownerId)).toEqual([
          `compaction: ${firstSummary}`,
          `compaction: ${secondSummary}`,
        ]);

        expect(script.calls).toHaveLength(4);
      } finally {
        await harness.close();
      }
    },
    TEST_TIMEOUT_MS,
  );

  it(
    'a command to a working or a failed root is refused and leaves no compact message in its queue',
    async () => {
      const ownerId = await newUser();
      const held = createLatch();
      const model = createScriptedModel();

      const rows = [
        {
          name: 'working',
          agent: 'manual-compaction int-2 working',
          script: model.script({ agent: 'manual-compaction int-2 working' }, [
            { text: 'First answer.' },
            { text: 'Held answer.', latch: held },
          ]),
          reached: () => held.reached(),
        },
        {
          name: 'failed',
          agent: 'manual-compaction int-2 failed',
          script: model.script(
            { agent: 'manual-compaction int-2 failed' },
            [{ text: 'First answer.' }],
            { thereafter: modelError() },
          ),
          reached: async () => {},
        },
      ];

      const harness = await createAgentsHarness({
        model,
        library: createLibraryDouble(),
        access: {},
      });

      try {
        const outcomes = [];

        for (const row of rows) {
          // Given: the root answered its task, then a second message is working or has failed
          await setRootRecord(harness.library, testRecord(row.agent));

          const { agentId } = await harness.sessions.start({
            ownerId,
            prompt: `INT-2 ${row.name}: answer once`,
            description: `${row.name} root`,
          });

          await waitForTaskStatus(harness, agentId, ownerId, 'waiting');

          await harness.sessions.send({
            agentId,
            ownerId,
            text: `INT-2 ${row.name}: second message`,
          });

          await row.reached();

          if (row.name === 'failed') {
            await waitForTaskStatus(harness, agentId, ownerId, 'failed');
          }

          const callsBefore = row.script.calls.length;

          // When: the command comes
          const refusal = await harness.sessions
            .compact({ agentId, ownerId })
            .then(
              () => 'accepted',
              (error: { code?: string }) => error.code,
            );

          outcomes.push({
            row: row.name,
            refusal,
            compactRows: (await compactMessages(harness, agentId)).length,
            status: (await harness.runtime.tasks.get(agentId, ownerId)).status,
            newCalls: row.script.calls.length - callsBefore,
          });
        }

        // Then: refused, nothing queued, the root as it was
        expect(outcomes).toEqual([
          {
            row: 'working',
            refusal: 'COMPACT_NOT_AVAILABLE',
            compactRows: 0,
            status: 'running',
            newCalls: 0,
          },
          {
            row: 'failed',
            refusal: 'COMPACT_NOT_AVAILABLE',
            compactRows: 0,
            status: 'failed',
            newCalls: 0,
          },
        ]);
      } finally {
        held.open();
        await harness.close();
      }
    },
    TEST_TIMEOUT_MS,
  );

  it(
    'a manual compaction cut by a restart is repeated whole and leaves one compaction',
    async () => {
      const ownerId = await newUser();
      const agent = 'manual-compaction int-3';
      const summary = scriptedSummary('the talk before the restart');
      const held = createLatch();
      const model = createScriptedModel();

      const script = model.script({ agent }, [
        { text: 'First answer.' },
        { text: summary, latch: held },
        { text: summary },
      ]);

      const options = {
        model,
        library: createLibraryDouble(),
        access: {},
        root: testRecord(agent),
      };

      const harnesses: AgentsHarness[] = [];

      try {
        // Given: on the zombie the root answered and waits; the command's compaction call is held
        const zombie = await createAgentsHarness({
          ...options,
          runtimeConfig: ZOMBIE_RUNTIME,
        });

        harnesses.push(zombie);

        const { agentId } = await zombie.sessions.start({
          ownerId,
          prompt: 'INT-3: answer, then compact across a restart',
          description: 'restarted compaction',
        });

        await waitForTaskStatus(zombie, agentId, ownerId, 'waiting');
        await zombie.sessions.compact({ agentId, ownerId });
        await held.reached();

        // When: the second instance starts and repeats the lost step
        const restarted = await createAgentsHarness(options);
        harnesses.push(restarted);
        await script.called(3);

        await waitFor(
          () => compactionLines(restarted, agentId, ownerId),
          (lines) => lines.length === 1,
          'the repeated manual compaction',
        );

        await waitForTaskStatus(restarted, agentId, ownerId, 'waiting');

        // When: the zombie's held call answers; its result is rejected
        held.open();

        await waitFor(
          async () =>
            zombie.logs.filter(
              (record) =>
                record.message ===
                  'step result rejected: the attempt is no longer current' &&
                record.fields.taskId === agentId,
            ),
          (records) => records.length === 1,
          'the zombie step result to be rejected',
        );

        // Then: one compaction, the command delivered once, no further model call
        expect(await compactionLines(restarted, agentId, ownerId)).toEqual([
          `compaction: ${summary}`,
        ]);

        expect(await compactMessages(restarted, agentId)).toEqual([
          { delivered: true },
        ]);

        expect(script.calls).toHaveLength(3);
      } finally {
        held.open();
        await closeAll(harnesses);
      }
    },
    TEST_TIMEOUT_MS,
  );
});
