import { describe, expect, it } from 'vitest';

import {
  createLatch,
  createLibraryDouble,
  createScriptedModel,
  inputLines,
  platformMessages,
  scriptedSummary,
} from '@overture-os/agents/testing';
import { newUser, waitFor } from '@overture-os/db/testing';
import {
  createFixtureFiles,
  fixtureCallsOf,
  holdCall,
} from '@overture-os/mcp-fixture';

import {
  childNoticesOf,
  closeAll,
  createAgentsHarness,
  historyLines,
  historyOf,
  sessionTaskRowsOf,
  START_TEST_DEEP_AGENT,
  TEST_MODEL_DEFAULT,
  testDeepAgent,
  testRecord,
  testSubagent,
  toolCallRowsOf,
  waitForTaskStatus,
  ZOMBIE_RUNTIME,
  type AgentsHarness,
} from './support/agentsHarness';
import { LOGS_SERVER } from './support/mcp-servers';

/** Bound of one in-process test; the rows settle far sooner. */
const TEST_TIMEOUT_MS = 120_000;

/**
 * Context window of `TEST_MODEL_DEFAULT` in the test: a step compacts once its request estimate, the
 * tool descriptions of a first call among it, reaches 90% of it.
 */
const CONTEXT_WINDOW = 50_000;
/** The compaction threshold of {@link CONTEXT_WINDOW}, ceil(0.9 * 50 000): an answer that reports this many input tokens makes the next step a compaction. */
const COMPACT_AT_TOKENS = 45_000;
/** The answer limit of `TEST_MODEL_DEFAULT`: the answer room of the request estimate, small beside the window. */
const MAX_OUTPUT_TOKENS = 100;

/** The fixture's read tool `get_trace` (the `logs` server) as the model names it, and its arguments. */
const GET_TRACE = `mcp__${LOGS_SERVER}__get_trace`;
const TRACE_A = { traceId: 'a'.repeat(32) };

/** The log record of a step result the runtime rejected because its attempt was lost. */
const REJECTED_STEP = 'step result rejected: the attempt is no longer current';

/** The deep agent's summary under the six headings; the step stores it as it is. */
const TASK_WORK_SUMMARY = scriptedSummary('the task work so far');

/** A scripted `task_create` call. */
function taskCreate(subject: string, progressLabel?: string) {
  return {
    tool: 'task_create',
    args: {
      subject,
      description: `Description: ${subject}`,
      ...(progressLabel === undefined ? {} : { progressLabel }),
    },
  };
}

/** A scripted `task_update` call. */
function taskUpdate(taskId: number, status: string) {
  return { tool: 'task_update', args: { taskId, status } };
}

/** The deep agent the root started: the child of its first tool call. */
async function startedDeepAgent(
  harness: AgentsHarness,
  rootId: string,
): Promise<string> {
  const calls = await waitFor(
    () => toolCallRowsOf(harness.db, rootId),
    (rows) => rows.some((row) => row.childTaskId !== null),
    `the deep agent of root ${rootId}`,
  );

  const childId = calls.find((row) => row.childTaskId !== null)?.childTaskId;
  if (childId === undefined || childId === null) {
    throw new Error(`root ${rootId} started no deep agent`);
  }

  return childId;
}

describe('deep-agents / task-list - the list belongs to the session: written with the step, never lost or doubled', () => {
  it(
    'the task list is written with the step and survives a replayed step, a restart, compaction and a new message without a double or a renumbering',
    async () => {
      // Given: a deep agent record with one subagent and the `logs` server; the root starts it; the deep agent's
      // first read call is held on the fixture, and its second model call is held by a latch
      const ownerId = await newUser();
      const library = createLibraryDouble();

      const deepAgentRecordId = library.add(
        testDeepAgent('planning deep agent', {
          prompt: 'You plan the work and do it.',
          servers: [LOGS_SERVER],
          model: TEST_MODEL_DEFAULT,
          maxTurns: 20,
          subagents: [testSubagent('helper')],
          finalSubagent: null,
          listDelegation: true,
          selfLearning: false,
          scripts: [],
        }),
      );

      const fixture = createFixtureFiles();
      const traceHeld = fixture.latch('trace-held');
      fixture.setFaults([holdCall('get_trace', TRACE_A, traceHeld)]);
      const secondCallHeld = createLatch();
      const model = createScriptedModel();

      model.script(
        { task: 'Start the planner' },
        [
          {
            calls: [
              {
                tool: START_TEST_DEEP_AGENT,
                args: {
                  deepAgent: deepAgentRecordId,
                  prompt: 'Plan the work',
                  description: 'planner',
                },
              },
            ],
          },
        ],
        { thereafter: { text: 'noted' } },
      );

      const deepAgent = model.script({ agent: 'planning deep agent' }, [
        {
          calls: [
            taskCreate('Collect logs', 'Collecting logs'),
            taskCreate('Match with orders'),
            taskCreate('Write the finding'),
            { tool: GET_TRACE, args: TRACE_A },
          ],
        },
        {
          calls: [taskUpdate(1, 'in_progress')],
          usage: { inputTokens: COMPACT_AT_TOKENS },
          latch: secondCallHeld,
        },
        { text: TASK_WORK_SUMMARY },
        {
          calls: [
            taskUpdate(1, 'completed'),
            taskUpdate(2, 'completed'),
            taskUpdate(3, 'completed'),
          ],
        },
        { text: 'all done' },
        { calls: [taskCreate('Recheck the finding')] },
        { calls: [taskUpdate(4, 'completed')] },
        { text: 'done again' },
      ]);

      const options = {
        model,
        fixture,
        library,
        access: { [ownerId]: [LOGS_SERVER] },
        root: testRecord('root'),
        deepAgentStarter: true,
        contextLimits: {
          [TEST_MODEL_DEFAULT]: {
            contextWindowTokens: CONTEXT_WINDOW,
            maxOutputTokens: MAX_OUTPUT_TOKENS,
          },
        },
      };

      const harnesses: AgentsHarness[] = [];

      try {
        const zombie = await createAgentsHarness({
          ...options,
          runtimeConfig: ZOMBIE_RUNTIME,
        });

        harnesses.push(zombie);

        const { agentId: rootId } = await zombie.sessions.start({
          ownerId,
          prompt: 'Start the planner',
          description: 'root',
        });

        const deepAgentId = await startedDeepAgent(zombie, rootId);

        // When: the zombie's tool step holds the read call, before its commit
        await waitFor(
          () =>
            fixtureCallsOf(fixture.callLog, {
              tool: 'get_trace',
              args: TRACE_A,
            }),
          (calls) => calls.length === 1,
          'the held read call of the zombie',
        );

        // Then: nothing of the list is written before the commit
        expect(await sessionTaskRowsOf(zombie.db, deepAgentId)).toEqual([]);

        // When: the restarted server starts, requeues the zombie's step as a lost one and replays the tool step
        const restarted = await createAgentsHarness(options);
        harnesses.push(restarted);
        await secondCallHeld.reached();

        // Then (row A): three tasks, numbered 1-3, written once; each call has one result
        expect(await sessionTaskRowsOf(restarted.db, deepAgentId)).toEqual([
          '1 pending Collect logs',
          '2 pending Match with orders',
          '3 pending Write the finding',
        ]);

        const firstAnswer = [
          'task: Plan the work',
          `model_answer:  [task_create, task_create, task_create, ${LOGS_SERVER}/get_trace]`,
          'tool_result: task_create success',
          'tool_result: task_create success',
          'tool_result: task_create success',
          'tool_result: get_trace success',
        ];

        expect(
          historyLines(await historyOf(restarted, deepAgentId, ownerId)),
        ).toEqual(firstAnswer);

        // When: the run goes on: the first task starts, the history is compacted, the deep agent completes the
        // tasks and answers
        secondCallHeld.open();
        await waitForTaskStatus(restarted, deepAgentId, ownerId, 'completed');

        // Then: the run ended with its answer as the report
        const reports = (
          await childNoticesOf(restarted.db, rootId, deepAgentId)
        ).map(
          (notice) =>
            `${notice.payload.status} ${notice.payload.result?.report ?? ''}`,
        );

        expect(reports).toEqual(['completed all done']);

        // Then (row B): the summary holds no list; the first call after it starts
        // with the list as it stands, and the next one keeps that start and is told of the change in a platform message
        const taskList = [
          '1. [in_progress] Collect logs',
          '2. [pending] Match with orders',
          '3. [pending] Write the finding',
        ].join('\n');

        const completedList = [
          '1. [completed] Collect logs',
          '2. [completed] Match with orders',
          '3. [completed] Write the finding',
        ].join('\n');

        expect(deepAgent.calls[2]?.temporaryMessage).toMatch(
          /^The conversation above is getting too long\./,
        );

        const afterCompaction = inputLines(
          deepAgent.calls[3]?.messages ?? [],
        ).join('\n');

        expect(afterCompaction).toContain(TASK_WORK_SUMMARY);
        expect(afterCompaction).not.toContain('Your task list');
        expect(deepAgent.calls[3]?.instructions).toContain(taskList);

        expect(platformMessages(deepAgent.calls[3]?.messages ?? [])).toEqual(
          [],
        );

        expect(deepAgent.calls[4]?.instructions).toBe(
          deepAgent.calls[3]?.instructions,
        );

        expect(platformMessages(deepAgent.calls[4]?.messages ?? [])).toEqual([
          expect.stringContaining(completedList),
        ]);

        // When: the owner continues the finished deep agent with a message on the restarted server
        await restarted.sessions.send({
          agentId: deepAgentId,
          ownerId,
          text: 'Add one more check',
        });

        await deepAgent.called(8);
        await waitForTaskStatus(restarted, deepAgentId, ownerId, 'completed');

        // Then (row A): the list is the same, and the new task gets number 4
        expect(await sessionTaskRowsOf(restarted.db, deepAgentId)).toEqual([
          '1 completed Collect logs',
          '2 completed Match with orders',
          '3 completed Write the finding',
          '4 completed Recheck the finding',
        ]);

        // Then: the history holds every step once
        const history = historyLines(
          await historyOf(restarted, deepAgentId, ownerId),
        );

        expect(history).toEqual([
          ...firstAnswer,
          'model_answer:  [task_update]',
          'tool_result: task_update success',
          `compaction: ${TASK_WORK_SUMMARY}`,
          'event: compacted',
          'model_answer:  [task_update, task_update, task_update]',
          'tool_result: task_update success',
          'tool_result: task_update success',
          'tool_result: task_update success',
          'model_answer: all done []',
          'event: continued',
          'user_message: Add one more check',
          'model_answer:  [task_create]',
          'tool_result: task_create success',
          'model_answer:  [task_update]',
          'tool_result: task_update success',
          'model_answer: done again []',
        ]);

        // When: the zombie's held read call answers
        traceHeld.release();

        await waitFor(
          () =>
            zombie.logs.filter(
              (record) =>
                record.message === REJECTED_STEP &&
                record.fields.taskId === deepAgentId,
            ),
          (records) => records.length === 1,
          'the zombie tool step result to be rejected',
        );

        // Then: its late commit wrote nothing: still four tasks and the same history
        expect(await sessionTaskRowsOf(restarted.db, deepAgentId)).toHaveLength(
          4,
        );

        expect(
          historyLines(await historyOf(restarted, deepAgentId, ownerId)),
        ).toEqual(history);
      } finally {
        traceHeld.release();
        await closeAll(harnesses);
      }
    },
    TEST_TIMEOUT_MS,
  );
});
