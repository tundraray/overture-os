import { and, eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';

import {
  conversationMessages,
  createLatch,
  createLibraryDouble,
  createScriptedModel,
  modelError,
  type ReplyFromInput,
  type ScriptedModel,
} from '@overture-os/agents/testing';
import { toolResults } from '@overture-os/db';
import { newUser, waitFor } from '@overture-os/db/testing';

import {
  createAgentsHarness,
  historyLines,
  historyOf,
  START_TEST_DEEP_AGENT,
  taskCall,
  TEST_MODEL_DEFAULT,
  testDeepAgent,
  testRecord,
  testSubagent,
  toolCallRowsOf,
  waitForTaskStatus,
  type AgentsHarness,
} from './support/agentsHarness';

/** Bound of one in-process test; the rows settle far sooner. */
const TEST_TIMEOUT_MS = 120_000;

const DEEP_AGENT = 'delegating deep agent';
const SCOUT_A = 'scout-a';
const SCOUT_B = 'scout-b';

/** A harness whose root starts the deep agent `DEEP_AGENT` with two subagents, each given at most one single task. */
async function delegatingHarness(
  model: ScriptedModel,
): Promise<{ harness: AgentsHarness; recordId: string }> {
  const library = createLibraryDouble();

  const recordId = library.add(
    testDeepAgent(DEEP_AGENT, {
      prompt: 'You give the work to your scouts.',
      servers: [],
      model: TEST_MODEL_DEFAULT,
      maxTurns: 10,
      subagents: [testSubagent(SCOUT_A), testSubagent(SCOUT_B)],
      finalSubagent: null,
      listDelegation: true,
      selfLearning: false,
      scripts: [],
    }),
  );

  const harness = await createAgentsHarness({
    model,
    library,
    access: {},
    root: testRecord('root'),
    deepAgentStarter: true,
  });

  return { harness, recordId };
}

/** Starts a conversation whose root starts the deep agent on `task`; returns the root's and the deep agent's ids. */
async function startDeepAgent(
  harness: AgentsHarness,
  model: ScriptedModel,
  input: {
    readonly ownerId: string;
    readonly recordId: string;
    readonly task: string;
  },
): Promise<{ rootId: string; deepAgentId: string }> {
  const rootTask = `Start the deep agent: ${input.task}`;

  model.script(
    { task: rootTask },
    [
      {
        calls: [
          {
            tool: START_TEST_DEEP_AGENT,
            args: {
              deepAgent: input.recordId,
              prompt: input.task,
              description: 'deep agent',
            },
          },
        ],
      },
    ],
    { thereafter: { text: 'noted' } },
  );

  const { agentId: rootId } = await harness.sessions.start({
    ownerId: input.ownerId,
    prompt: rootTask,
    description: 'root',
  });

  const rows = await waitFor(
    () => toolCallRowsOf(harness.db, rootId),
    (calls) => calls.some((call) => call.childTaskId !== null),
    `the deep agent of root ${rootId}`,
  );

  const deepAgentId = rows.find(
    (call) => call.childTaskId !== null,
  )?.childTaskId;

  if (deepAgentId === undefined || deepAgentId === null) {
    throw new Error(`root ${rootId} started no deep agent`);
  }

  return { rootId, deepAgentId };
}

/** The `task` results of the deep agent: subagent, outcome and text, in call order. */
async function taskResultsOf(
  harness: AgentsHarness,
  deepAgentId: string,
  ownerId: string,
) {
  return (await historyOf(harness, deepAgentId, ownerId)).flatMap((entry) =>
    entry.kind === 'tool_result' && entry.content.tool === 'task'
      ? [
          {
            subagent: (entry.content.args as { subagentType: string })
              .subagentType,
            outcome: entry.content.outcome,
            text: entry.content.text,
          },
        ]
      : [],
  );
}

/** The callId of the deep agent's own `task` call in a recorded input. */
const taskCallId: (messages: Parameters<ReplyFromInput>[0]) => string = (
  messages,
) => {
  for (const message of messages) {
    if (message.role !== 'assistant') continue;

    const call = message.toolCalls.find(
      (candidate) => candidate.toolName === 'task',
    );

    if (call !== undefined) return call.toolCallId;
  }

  throw new Error('the deep agent made no task call');
};

describe('deep-agents / task - a deep agent gives work to its subagents with task and is woken once with every result', () => {
  it(
    'two task calls wake the deep agent once, the failed first one is an error, the second the answer',
    async () => {
      // Given: a deep agent whose first answer gives scout-a and scout-b a task
      const ownerId = await newUser();
      const model = createScriptedModel();
      const { harness, recordId } = await delegatingHarness(model);
      const assignmentA = 'Find the cause';
      const assignmentB = 'Check the logs';
      // The failing subagent fails only once the other has completed.
      const failLatch = createLatch();

      const deepAgent = model.script({ task: 'Investigate' }, [
        {
          calls: [
            taskCall({ subagentType: SCOUT_A, description: assignmentA }),
            taskCall({ subagentType: SCOUT_B, description: assignmentB }),
          ],
        },
        { text: 'Done' },
      ]);

      model.script({ task: assignmentA }, [], {
        thereafter: modelError(undefined, failLatch),
      });

      model.script({ task: assignmentB }, [{ text: 'The logs agree.' }]);

      try {
        // When: the root starts the deep agent and both subagents end
        const { rootId, deepAgentId } = await startDeepAgent(harness, model, {
          ownerId,
          recordId,
          task: 'Investigate',
        });

        // Only the succeeding subagent can complete while the failing one is held.
        await waitFor(
          async () =>
            (await harness.runtime.tasks.listTree(rootId, ownerId)).filter(
              (task) => task.parentId === deepAgentId,
            ),
          (subagents) =>
            subagents.length === 2 &&
            subagents.some((task) => task.status === 'completed'),
          'the succeeding subagent to complete',
        );

        failLatch.open();
        await waitForTaskStatus(harness, deepAgentId, ownerId, 'completed');

        // Then: one wake for both calls - the second model call holds both results; the failed one is an error with its reason
        const woken = conversationMessages(
          deepAgent.calls[1]?.messages ?? [],
        ).at(-1);

        expect(
          woken?.role === 'tool'
            ? woken.results.map((result) => result.toolName)
            : [],
        ).toEqual(['task', 'task']);

        const results = await taskResultsOf(harness, deepAgentId, ownerId);
        const failedText = 'The subagent failed: provider_unavailable: ';

        expect(results).toEqual([
          {
            subagent: SCOUT_A,
            outcome: 'tool_error',
            text: expect.stringMatching(new RegExp(`^${failedText}.+\\.$`)),
          },
          { subagent: SCOUT_B, outcome: 'success', text: 'The logs agree.' },
        ]);

        // Then: each subagent's history holds its assignment once
        const subagents = (
          await toolCallRowsOf(harness.db, deepAgentId)
        ).flatMap((call) =>
          call.childTaskId === null ? [] : [call.childTaskId],
        );

        expect(subagents).toHaveLength(2);

        for (const [index, subagentId] of subagents.entries()) {
          const lines = historyLines(
            await historyOf(harness, subagentId, ownerId),
          );

          expect(lines.filter((line) => line.startsWith('task: '))).toEqual([
            `task: ${index === 0 ? assignmentA : assignmentB}`,
          ]);
        }

        expect(deepAgent.calls).toHaveLength(2);
      } finally {
        await harness.close();
      }
    },
    TEST_TIMEOUT_MS,
  );

  it(
    'a list of five items starts five subagents and returns a cut table of five rows, the failed one with its reason, the full one read with read_tool_result',
    async () => {
      // Given: five items whose answers are longer than their share of the table; the third item's subagent fails
      const ownerId = await newUser();
      const model = createScriptedModel();
      const { harness, recordId } = await delegatingHarness(model);
      const instruction = 'Collect the facts of the city';
      const items = ['Moscow', 'Kazan', 'Tver', 'Perm', 'Omsk'];

      const answerOf = (item: string) =>
        `Answer for ${item}: ${'fact '.repeat(1500)}end of ${item}`;

      // The third item's subagent fails only once the other four have completed.
      const failLatch = createLatch();

      for (const [index, item] of items.entries()) {
        const task = `${instruction}\n\nItem: ${item}`;
        if (index === 2) {
          model.script({ task }, [], {
            thereafter: modelError(undefined, failLatch),
          });
        } else {
          model.script({ task }, [{ text: answerOf(item) }]);
        }
      }

      const readStored: ReplyFromInput = (messages) => ({
        calls: [
          { tool: 'read_tool_result', args: { callId: taskCallId(messages) } },
        ],
      });

      const deepAgent = model.script({ task: 'Collect five cities' }, [
        { calls: [taskCall({ subagentType: SCOUT_A, instruction, items })] },
        readStored,
        { text: 'The cities are collected.' },
      ]);

      try {
        // When: the deep agent gives the list, then reads the stored table
        const { rootId, deepAgentId } = await startDeepAgent(harness, model, {
          ownerId,
          recordId,
          task: 'Collect five cities',
        });

        await waitFor(
          async () =>
            (await harness.runtime.tasks.listTree(rootId, ownerId)).filter(
              (task) =>
                task.parentId === deepAgentId && task.status === 'completed',
            ),
          (completed) => completed.length === 4,
          'the four succeeding subagents to complete',
        );

        failLatch.open();
        await waitForTaskStatus(harness, deepAgentId, ownerId, 'completed');

        // Then: five subagents, one per item, under the deep agent
        const children = (await harness.sessions.list(rootId, ownerId)).filter(
          (view) => view.parentId === deepAgentId,
        );

        expect(
          children.map(({ description, status }) => ({ description, status })),
        ).toEqual(
          items.map((item, index) => ({
            description: item,
            status: index === 2 ? 'failed' : 'completed',
          })),
        );

        // Then: the table has five rows in item order, the failed one with its reason, and is cut with the line naming the call
        const [result] = await taskResultsOf(harness, deepAgentId, ownerId);
        const lines = (result?.text ?? '').split('\n');

        expect(
          lines
            .slice(2, 7)
            .map((line) => line.split(' | ').slice(0, 3).join(' | ')),
        ).toEqual([
          '| 1 | Moscow | completed',
          '| 2 | Kazan | completed',
          '| 3 | Tver | failed',
          '| 4 | Perm | completed',
          '| 5 | Omsk | completed',
        ]);

        expect(lines[4]).toContain('provider_unavailable');
        const callId = taskCallId(deepAgent.calls[1]?.messages ?? []);
        expect(lines.at(-1)).toContain(`read_tool_result (callId "${callId}")`);

        // Then: the full table is stored under the call with every whole answer, and read_tool_result reads it
        const [stored] = await harness.db
          .select({ text: toolResults.text })
          .from(toolResults)
          .where(
            and(
              eq(toolResults.conversationId, deepAgentId),
              eq(toolResults.callId, callId),
            ),
          );

        for (const [index, item] of items.entries()) {
          if (index !== 2) expect(stored?.text).toContain(answerOf(item));
        }

        const read = (await historyOf(harness, deepAgentId, ownerId)).find(
          (entry) =>
            entry.kind === 'tool_result' &&
            entry.content.tool === 'read_tool_result',
        );

        expect(read?.kind === 'tool_result' ? read.content.outcome : null).toBe(
          'success',
        );

        expect(read?.kind === 'tool_result' ? read.content.text : '').toContain(
          '| 1 | Moscow | completed | Answer for Moscow:',
        );
      } finally {
        await harness.close();
      }
    },
    TEST_TIMEOUT_MS,
  );
});
