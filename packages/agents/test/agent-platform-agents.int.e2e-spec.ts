import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';

import type { AgentTurnMessage } from '@overture-os/agents';
import {
  createLatch,
  createLibraryDouble,
  createScriptedModel,
  inputLines,
  type ScriptedToolCall,
} from '@overture-os/agents/testing';
import type { LogRecord } from '@overture-os/common';
import { RecordToolSchema } from '@overture-os/contracts';
import { newUser, waitFor } from '@overture-os/db/testing';
import {
  argsHash,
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
  ledgerRowsOf,
  LOST_ANSWER,
  setRootRecord,
  TEST_MODEL_CHOSEN,
  TEST_MODEL_DEFAULT,
  testRecord,
  toolCallRowsOf,
  waitForTaskStatus,
  ZOMBIE_RUNTIME,
  type AgentsHarness,
  type ChildNotice,
} from './support/agentsHarness';
import { BACKOFFICE_SERVER, LOGS_SERVER } from './support/mcp-servers';

/** Bound of one in-process test; the rows settle far sooner. */
const TEST_TIMEOUT_MS = 120_000;

/** Arguments of the fixture's read tool `get_trace` (the `logs` server): two distinct calls of one tool. */
const TRACE_A = { traceId: 'a'.repeat(32) };
const TRACE_B = { traceId: 'b'.repeat(32) };
/** `get_trace` of the `logs` server as the model names it. */
const GET_TRACE = `mcp__${LOGS_SERVER}__get_trace`;
/** The fixture's mutating tool (the `backoffice` server) as the model names it, and its arguments. */
const CREATE_INCIDENT_NOTE = `mcp__${BACKOFFICE_SERVER}__create_incident_note`;
const INCIDENT_NOTE = { orderId: 'ORD-1001', text: 'Customer charged twice' };
/** A built-in call that needs no server: the agent's descendants. */
const LIST_AGENTS: ScriptedToolCall = { tool: 'list_agents', args: {} };

/** A `start_agent` call of a scripted answer: `agent` is a record id, a subagent's name or `fork`. */
function startAgent(args: {
  agent: string;
  description: string;
  prompt: string;
}): ScriptedToolCall {
  return { tool: 'start_agent', args };
}

/** Every built-in tool a record may hold, as the built-in `general-purpose` record has them. */
const ALL_RECORD_TOOLS = RecordToolSchema.options;

/** Agents the agent started, in the order of its starting calls (`start_agent`, `start_test_deep_agent`). */
async function startedChildrenOf(
  harness: AgentsHarness,
  agentId: string,
): Promise<(string | undefined)[]> {
  const calls = await toolCallRowsOf(harness.db, agentId);
  return calls.flatMap((call) =>
    call.childTaskId === null ? [] : [call.childTaskId],
  );
}

/** Waits until the agent has started `count` children (1 by default) and returns the last of them. */
async function startedChild(
  harness: AgentsHarness,
  agentId: string,
  count = 1,
): Promise<string> {
  const children = await waitFor(
    () => startedChildrenOf(harness, agentId),
    (started) => started.length >= count,
    `child ${count} of agent ${agentId}`,
  );

  const child = children[count - 1];
  if (child === undefined) {
    throw new Error(`agent ${agentId} started no child ${count}`);
  }

  return child;
}

/** A parent's end notices as `<status>[ <reason>][ <report>]`. */
function noticeSummaries(notices: readonly ChildNotice[]): string[] {
  return notices.map(({ payload }) =>
    [payload.status, payload.failure?.reason, payload.result?.report]
      .filter((part): part is string => part !== undefined)
      .join(' '),
  );
}

/**
 * An agent's audit rows as `<server>/<tool> <state> <outcome>[ <reason>] <timed|untimed>`:
 * `timed` when the row has both its start and its end time. Arguments are compared as objects apart
 * (jsonb does not keep the key order).
 */
async function auditLinesOf(
  harness: AgentsHarness,
  agentId: string,
): Promise<string[]> {
  return (await toolCallRowsOf(harness.db, agentId)).map((call) =>
    [
      call.server === null ? call.tool : `${call.server}/${call.tool}`,
      call.state,
      call.outcome ?? '-',
      ...(call.refusalReason === null ? [] : [call.refusalReason]),
      call.startedAt !== null && call.finishedAt !== null ? 'timed' : 'untimed',
    ].join(' '),
  );
}

/** What the model got as the result of one of its earlier tool calls, as text. */
function toolOutputOf(
  messages: readonly AgentTurnMessage[],
  toolCallId: string | undefined,
): string {
  for (const message of messages) {
    if (message.role !== 'tool') continue;

    const result = message.results.find(
      (candidate) => candidate.toolCallId === toolCallId,
    );

    if (result !== undefined) {
      return typeof result.output === 'string'
        ? result.output
        : JSON.stringify(result.output);
    }
  }

  throw new Error(
    `The model input holds no result of call ${String(toolCallId)}`,
  );
}

/** Log records of one agent's steps with this message, from one harness. */
function stepLogsOf(
  harness: AgentsHarness,
  agentId: string,
  message: string,
): LogRecord[] {
  return harness.logs.filter(
    (record) => record.message === message && record.fields.taskId === agentId,
  );
}

const READ_THEN_NOTE = [
  { tool: GET_TRACE, args: TRACE_A },
  { tool: CREATE_INCIDENT_NOTE, args: INCIDENT_NOTE },
] as const satisfies readonly ScriptedToolCall[];

/**
 * Starts a root writer and waits until its step asks the user to confirm `create_incident_note`;
 * returns the agent and its one open request.
 */
async function startWriterUntilConfirmation(
  harness: AgentsHarness,
  request: { ownerId: string; prompt: string },
): Promise<{ agentId: string; decisionId: string }> {
  const { agentId } = await harness.sessions.start({
    ...request,
    description: 'writer',
  });

  await waitFor(
    () => harness.sessions.get(agentId, request.ownerId),
    (view) => view.status === 'awaiting_confirmation',
    'the confirmation request of the writer',
  );

  const open = (
    await harness.sessions.confirmations(agentId, request.ownerId)
  ).find((c) => c.status === 'open');

  if (open === undefined) {
    throw new Error('the writer has no confirmation request');
  }

  return { agentId, decisionId: open.decisionId };
}

describe('agents: integration (in-process runtime + agents, real Postgres, real MCP fixture, scripted model)', () => {
  it(
    "two children start in one step and work at once, a grandchild reports to its own parent, reports reach a free parent as its next turn and a busy one on the next step, and each model call is one ledger row on the session's model",
    async () => {
      // Given: a root that starts two general-purpose children in one answer (child one from a record on the chosen
      // model), then holds a read call on the fixture; child one reads and reports, child two starts a grandchild and
      // reports after it
      const ownerId = await newUser();
      const library = createLibraryDouble();
      const generalId = randomUUID();

      const general = {
        tools: ALL_RECORD_TOOLS,
        servers: [LOGS_SERVER],
        agents: [generalId],
        maxTurns: 40,
      };

      library.add(testRecord('general', { ...general, id: generalId }));

      library.add(
        testRecord('general-chosen', {
          ...general,
          model: TEST_MODEL_CHOSEN,
        }),
      );

      const fixture = createFixtureFiles();
      const rootRead = fixture.latch('root-read');
      fixture.setFaults([holdCall('get_trace', TRACE_A, rootRead)]);
      const bothChildren = createLatch();
      const grandchildHeld = createLatch();
      const model = createScriptedModel();

      const root = model.script({ task: 'Coordinate the two children' }, [
        {
          calls: [
            startAgent({
              agent: 'general-chosen',
              description: 'child one',
              prompt: 'Child one task',
            }),
            startAgent({
              agent: 'general',
              description: 'child two',
              prompt: 'Child two task',
            }),
          ],
        },
        { calls: [{ tool: GET_TRACE, args: TRACE_A }] },
        { text: 'waiting for child two' },
        { text: 'all done' },
      ]);

      const childOne = model.script({ task: 'Child one task' }, [
        { calls: [{ tool: GET_TRACE, args: TRACE_B }], latch: bothChildren },
        { text: 'report of child one' },
      ]);

      const childTwo = model.script({ task: 'Child two task' }, [
        {
          calls: [
            startAgent({
              agent: 'general',
              description: 'grandchild',
              prompt: 'Grandchild task',
            }),
          ],
          latch: bothChildren,
        },
        { text: 'child two waits for the grandchild' },
        { text: 'report of child two' },
      ]);

      const grandchild = model.script({ task: 'Grandchild task' }, [
        { text: 'report of grandchild', latch: grandchildHeld },
      ]);

      const harness = await createAgentsHarness({
        model,
        fixture,
        access: { [ownerId]: [LOGS_SERVER] },
        library,
        root: testRecord('deep agent', {
          tools: ['start_agent'],
          servers: [LOGS_SERVER],
        }),
      });

      try {
        // When: the root runs; its read is held while both children reach their first model call together
        const { agentId: rootId } = await harness.sessions.start({
          ownerId,
          prompt: 'Coordinate the two children',
          description: 'root',
        });

        await waitFor(
          () =>
            fixtureCallsOf(fixture.callLog, {
              tool: 'get_trace',
              args: TRACE_A,
            }),
          (calls) => calls.length === 1,
          'the root read call on the fixture',
        );

        await bothChildren.reached(2);
        // Then: both children are inside their first model call at the same time
        expect([childOne.calls.length, childTwo.calls.length]).toEqual([1, 1]);
        bothChildren.open();

        const [childOneId, childTwoId] = await startedChildrenOf(
          harness,
          rootId,
        );

        if (childOneId === undefined || childTwoId === undefined) {
          throw new Error('the root started no two children');
        }

        await waitForTaskStatus(harness, childOneId, ownerId, 'completed');
        await grandchildHeld.reached();
        await childTwo.called(2);
        await waitForTaskStatus(harness, childTwoId, ownerId, 'waiting');

        // Then: child two answered text while its grandchild works, and still works
        expect((await harness.sessions.get(childTwoId, ownerId)).status).toBe(
          'working',
        );

        rootRead.release();
        await root.called(3);
        await waitForTaskStatus(harness, rootId, ownerId, 'waiting');
        grandchildHeld.open();
        await waitForTaskStatus(harness, childTwoId, ownerId, 'completed');
        await root.called(4);
        await waitForTaskStatus(harness, rootId, ownerId, 'waiting');

        // Then: both start_agent results came back in one step, with two distinct agent ids; the platform message that
        // names the new agents stands before the next answer
        const rootCalls = await toolCallRowsOf(harness.db, rootId);

        expect(
          rootCalls.map(
            (call) => `${call.answerSeq} ${call.tool} ${call.outcome}`,
          ),
        ).toEqual([
          '2 start_agent success',
          '2 start_agent success',
          '6 get_trace success',
        ]);

        expect(new Set([childOneId, childTwoId]).size).toBe(2);

        expect(inputLines(root.calls[1]?.messages ?? [])).toEqual([
          'user: Coordinate the two children',
          'assistant:  [start_agent, start_agent]',
          'tool: start_agent, start_agent',
        ]);

        // Then: each child's history starts at its task and holds nothing of the root
        expect(
          historyLines(await historyOf(harness, childOneId, ownerId)),
        ).toEqual([
          'task: Child one task',
          `model_answer:  [${LOGS_SERVER}/get_trace]`,
          'tool_result: get_trace success',
          'model_answer: report of child one []',
        ]);

        expect(
          historyLines(await historyOf(harness, childTwoId, ownerId)),
        ).toEqual([
          'task: Child two task',
          'model_answer:  [start_agent]',
          'tool_result: start_agent success',
          'model_answer: child two waits for the grandchild []',
          'child_report: grandchild completed',
          'model_answer: report of child two []',
        ]);

        // Then: the grandchild reported to child two, not to the root
        const [grandchildId] = await startedChildrenOf(harness, childTwoId);
        if (grandchildId === undefined) {
          throw new Error('child two started no grandchild');
        }

        const rootHistory = await historyOf(harness, rootId, ownerId);

        expect(
          rootHistory.flatMap((entry) =>
            entry.kind === 'child_report' ? [entry.content.agentId] : [],
          ),
        ).toEqual([childOneId, childTwoId]);

        // Then: child one's report, sent while the root's read call ran, stands after the read result and
        // reached the root's next model call; child two's report woke the waiting root by itself
        expect(historyLines(rootHistory)).toEqual([
          'task: Coordinate the two children',
          'model_answer:  [start_agent, start_agent]',
          'tool_result: start_agent success',
          'tool_result: start_agent success',
          `model_answer:  [${LOGS_SERVER}/get_trace]`,
          'tool_result: get_trace success',
          'child_report: child one completed',
          'model_answer: waiting for child two []',
          'child_report: child two completed',
          'model_answer: all done []',
        ]);

        const thirdInput = inputLines(root.calls[2]?.messages ?? []);

        expect(thirdInput.slice(0, 5)).toEqual([
          'user: Coordinate the two children',
          'assistant:  [start_agent, start_agent]',
          'tool: start_agent, start_agent',
          `assistant:  [mcp__${LOGS_SERVER}__get_trace]`,
          `tool: mcp__${LOGS_SERVER}__get_trace`,
        ]);

        expect(thirdInput).toHaveLength(6);

        expect(thirdInput[5]).toContain(
          `<data source="child agent report" author="${childOneId}">`,
        );

        expect(thirdInput[5]).toContain('report of child one');
        const fourthInput = inputLines(root.calls[3]?.messages ?? []);
        expect(fourthInput.at(-2)).toBe('assistant: waiting for child two []');

        expect(fourthInput.at(-1)).toContain(
          `<data source="child agent report" author="${childTwoId}">`,
        );

        expect(fourthInput.at(-1)).toContain('report of child two');

        expect(
          root.calls.flatMap((call) => inputLines(call.messages)).join('\n'),
        ).not.toContain(grandchildId);

        // Then: one ledger row per model call, with the session's task and the session's model
        expect(model.calls).toHaveLength(10);

        const ledger = (await ledgerRowsOf(harness.db, ownerId)).map(
          (row) => `${row.taskId} ${row.model}`,
        );

        expect(ledger.sort()).toEqual(
          [
            ...Array<string>(4).fill(`${rootId} ${TEST_MODEL_DEFAULT}`),
            ...Array<string>(2).fill(`${childOneId} ${TEST_MODEL_CHOSEN}`),
            ...Array<string>(3).fill(`${childTwoId} ${TEST_MODEL_DEFAULT}`),
            `${grandchildId} ${TEST_MODEL_DEFAULT}`,
          ].sort(),
        );

        expect(childOne.calls.map((call) => call.model)).toEqual([
          TEST_MODEL_CHOSEN,
          TEST_MODEL_CHOSEN,
        ]);

        expect(grandchild.calls.map((call) => call.model)).toEqual([
          TEST_MODEL_DEFAULT,
        ]);

        // Then: the view shows the chosen model and no token or cost field
        const view = await harness.sessions.get(childOneId, ownerId);
        expect(view.model).toBe(TEST_MODEL_CHOSEN);

        expect(Object.keys(view).sort()).toEqual([
          'agentId',
          'createdAt',
          'depth',
          'description',
          'failureReason',
          'finishedAt',
          'firstRun',
          'forkedFrom',
          'model',
          'name',
          'origin',
          'parentId',
          'rootId',
          'status',
          'waitReason',
        ]);
      } finally {
        rootRead.release();
        await harness.close();
      }
    },
    TEST_TIMEOUT_MS,
  );

  it(
    'messages sent to an agent while its read call runs stand in the history after that result in the order sent, the next model call sees them, and a message to a waiting root starts its turn',
    async () => {
      // Given: a root whose read call is held on the fixture
      const ownerId = await newUser();
      const fixture = createFixtureFiles();
      const held = fixture.latch('read');
      fixture.setFaults([holdCall('get_trace', TRACE_A, held)]);
      const model = createScriptedModel();

      const reader = model.script({ task: 'Read the trace' }, [
        { calls: [{ tool: GET_TRACE, args: TRACE_A }] },
        { text: 'answer after the messages' },
        { text: 'answer to the fourth message' },
      ]);

      const harness = await createAgentsHarness({
        model,
        fixture,
        access: { [ownerId]: [LOGS_SERVER] },
        root: testRecord('reader', { servers: [LOGS_SERVER] }),
      });

      try {
        const { agentId } = await harness.sessions.start({
          ownerId,
          prompt: 'Read the trace',
          description: 'reader',
        });

        await waitFor(
          () =>
            fixtureCallsOf(fixture.callLog, {
              tool: 'get_trace',
              args: TRACE_A,
            }),
          (calls) => calls.length === 1,
          'the read call on the fixture',
        );

        // When: two messages, then a third, reach the agent while its call runs; the call is released
        await harness.sessions.send({
          agentId,
          ownerId,
          text: 'first message',
        });

        await harness.sessions.send({
          agentId,
          ownerId,
          text: 'second message',
        });

        await harness.sessions.send({
          agentId,
          ownerId,
          text: 'third message',
        });

        held.release();
        await reader.called(2);
        await waitForTaskStatus(harness, agentId, ownerId, 'waiting');

        // Then: the messages stand after the result in the order sent, and the next call sees all three
        expect(
          historyLines(await historyOf(harness, agentId, ownerId)),
        ).toEqual([
          'task: Read the trace',
          `model_answer:  [${LOGS_SERVER}/get_trace]`,
          'tool_result: get_trace success',
          'user_message: first message',
          'user_message: second message',
          'user_message: third message',
          'model_answer: answer after the messages []',
        ]);

        expect(inputLines(reader.calls[1]?.messages ?? [])).toEqual([
          'user: Read the trace',
          `assistant:  [mcp__${LOGS_SERVER}__get_trace]`,
          `tool: mcp__${LOGS_SERVER}__get_trace`,
          'user: first message',
          'user: second message',
          'user: third message',
        ]);

        // When: one message reaches the root waiting after its text answer
        await harness.sessions.send({
          agentId,
          ownerId,
          text: 'fourth message',
        });

        await reader.called(3);
        await waitForTaskStatus(harness, agentId, ownerId, 'waiting');

        // Then: the message alone woke it, and its next model input begins the turn with that message
        expect(inputLines(reader.calls[2]?.messages ?? []).slice(-2)).toEqual([
          'assistant: answer after the messages []',
          'user: fourth message',
        ]);

        expect(
          historyLines(await historyOf(harness, agentId, ownerId)).slice(-2),
        ).toEqual([
          'user_message: fourth message',
          'model_answer: answer to the fourth message []',
        ]);
      } finally {
        held.release();
        await harness.close();
      }
    },
    TEST_TIMEOUT_MS,
  );

  it(
    'an agent that hits its turn limit fails with turn_limit and tells its parent, is continued by a message in the same session with a full limit, and a finished agent restarts as a new one with the same definition, task, model and parent',
    async () => {
      // Given: under a parent, an agent with maxTurns 2 whose script always asks for a tool; the parent starts it
      const ownerId = await newUser();
      const library = createLibraryDouble();

      library.add(
        testRecord('limited', { tools: ['list_agents'], maxTurns: 2 }),
      );

      const model = createScriptedModel();

      model.script(
        { task: 'Parent of the limited agent' },
        [
          {
            calls: [
              startAgent({
                agent: 'limited',
                description: 'limited',
                prompt: 'Limited task',
              }),
            ],
          },
        ],
        { thereafter: { text: 'noted' } },
      );

      const limited = model.script({ task: 'Limited task' }, [
        { calls: [LIST_AGENTS] },
        { calls: [LIST_AGENTS] },
        { calls: [LIST_AGENTS] },
        { text: 'report after the continue' },
        { text: 'report of the restarted agent' },
      ]);

      const harness = await createAgentsHarness({
        model,
        access: {},
        library,
        root: testRecord('parent', { tools: ['start_agent'] }),
      });

      try {
        const { agentId: parentId } = await harness.sessions.start({
          ownerId,
          prompt: 'Parent of the limited agent',
          description: 'parent',
        });

        const agentId = await startedChild(harness, parentId);

        // When: it runs out of turns
        await waitForTaskStatus(harness, agentId, ownerId, 'failed');

        // Then: exactly two model calls, `failed` with turn_limit, one notice with that reason to the parent
        expect(limited.calls).toHaveLength(2);
        const failed = await harness.sessions.get(agentId, ownerId);

        expect([failed.status, failed.failureReason]).toEqual([
          'failed',
          'turn_limit',
        ]);

        expect(
          noticeSummaries(await childNoticesOf(harness.db, parentId, agentId)),
        ).toEqual(['failed turn_limit']);

        // When: a message continues the failed agent
        await harness.sessions.send({ agentId, ownerId, text: 'try again' });
        await waitForTaskStatus(harness, agentId, ownerId, 'completed');

        // Then: the same session, the whole history without the `failed` and `continued` events
        // and the message last, a full limit again (two more calls), and a second notice to the parent
        expect(limited.calls).toHaveLength(4);

        expect(inputLines(limited.calls[2]?.messages ?? [])).toEqual([
          'user: Limited task',
          'assistant:  [list_agents]',
          'tool: list_agents',
          'assistant:  [list_agents]',
          'tool: list_agents',
          'user: try again',
        ]);

        expect(
          historyLines(await historyOf(harness, agentId, ownerId)),
        ).toEqual([
          'task: Limited task',
          'model_answer:  [list_agents]',
          'tool_result: list_agents empty',
          'model_answer:  [list_agents]',
          'tool_result: list_agents empty',
          'event: failed turn_limit',
          'event: continued',
          'user_message: try again',
          'model_answer:  [list_agents]',
          'tool_result: list_agents empty',
          'model_answer: report after the continue []',
        ]);

        expect(
          noticeSummaries(await childNoticesOf(harness.db, parentId, agentId)),
        ).toEqual(['failed turn_limit', 'completed report after the continue']);

        // When: the finished agent is restarted
        const { agentId: restartedId } = await harness.sessions.restart({
          agentId,
          ownerId,
        });

        await waitForTaskStatus(harness, restartedId, ownerId, 'completed');

        // Then: a new agent with the same definition, task, model and parent; its history starts anew; the old one stays listed
        expect(restartedId).not.toBe(agentId);
        const restarted = await harness.sessions.get(restartedId, ownerId);

        expect([
          restarted.name,
          restarted.description,
          restarted.model,
          restarted.parentId,
        ]).toEqual(['limited', 'limited', TEST_MODEL_DEFAULT, parentId]);

        expect(inputLines(limited.calls[4]?.messages ?? [])).toEqual([
          'user: Limited task',
        ]);

        expect(
          historyLines(await historyOf(harness, restartedId, ownerId)),
        ).toEqual([
          'task: Limited task',
          'model_answer: report of the restarted agent []',
        ]);

        const listed = (await harness.sessions.list(parentId, ownerId)).map(
          (view) => view.agentId,
        );

        expect(listed).toEqual(expect.arrayContaining([agentId, restartedId]));

        // Then: an agent that has not finished is not restarted
        await expect(
          harness.sessions.restart({ agentId: parentId, ownerId }),
        ).rejects.toMatchObject({
          code: 'NOT_FINISHED',
        });
      } finally {
        await harness.close();
      }
    },
    TEST_TIMEOUT_MS,
  );

  it(
    "a revive message that arrives during a child's last step finishes the task, notifies the parent once and requeues the task with that message",
    async () => {
      // Given: a child the root started holds its last model call, which answers text without calls
      const ownerId = await newUser();
      const library = createLibraryDouble();
      library.add(testRecord('last-step'));
      const lastStep = createLatch();
      const model = createScriptedModel();

      model.script(
        { task: 'Root of the last step' },
        [
          {
            calls: [
              startAgent({
                agent: 'last-step',
                description: 'last step',
                prompt: 'Last step task',
              }),
            ],
          },
        ],
        { thereafter: { text: 'noted' } },
      );

      const child = model.script({ task: 'Last step task' }, [
        { text: 'first report', latch: lastStep },
        { text: 'second report' },
      ]);

      const harness = await createAgentsHarness({
        model,
        access: {},
        library,
        root: testRecord('root', { tools: ['start_agent'] }),
      });

      try {
        const { agentId: rootId } = await harness.sessions.start({
          ownerId,
          prompt: 'Root of the last step',
          description: 'root',
        });

        const agentId = await startedChild(harness, rootId);

        // When: a message reaches the child during that call, then the call answers
        await lastStep.reached();
        await harness.sessions.send({ agentId, ownerId, text: 'late message' });
        lastStep.open();
        await child.called(2);

        await waitFor(
          () => childNoticesOf(harness.db, rootId, agentId),
          (notices) => notices.length === 2,
          'the second notice of the child',
        );

        // Then: one notice per end, each with its report
        expect(
          noticeSummaries(await childNoticesOf(harness.db, rootId, agentId)),
        ).toEqual(['completed first report', 'completed second report']);

        // Then: the task was queued again by the message right after its first end, with the same id
        expect(
          stepLogsOf(harness, agentId, 'task ended').map(
            ({ fields }) =>
              `${String(fields.to)} revived=${String(fields.revived)}`,
          ),
        ).toEqual(['completed revived=true', 'completed revived=false']);

        // Then: the next step saw the message in the same session
        expect(inputLines(child.calls[1]?.messages ?? [])).toEqual([
          'user: Last step task',
          'assistant: first report []',
          'user: late message',
        ]);

        expect(
          historyLines(await historyOf(harness, agentId, ownerId)),
        ).toEqual([
          'task: Last step task',
          'model_answer: first report []',
          'event: continued',
          'user_message: late message',
          'model_answer: second report []',
        ]);

        expect((await harness.sessions.get(agentId, ownerId)).status).toBe(
          'completed',
        );
      } finally {
        await harness.close();
      }
    },
    TEST_TIMEOUT_MS,
  );

  it(
    'interrupting an agent with a call in flight shows interrupted in the command, closes the call, waits without a model call until a message comes, and marks a call already sending as unknown',
    async () => {
      // Given: two agents of one owner, each with a call held on the fixture: a read call and a confirmed
      // create_incident_note already sending
      const ownerId = await newUser();
      const fixture = createFixtureFiles();
      const readHeld = fixture.latch('read-held');
      const noteSending = fixture.latch('note-sending');

      fixture.setFaults([
        holdCall('get_trace', TRACE_B, readHeld),
        holdCall('create_incident_note', INCIDENT_NOTE, noteSending),
      ]);

      const model = createScriptedModel();

      const reader = model.script({ task: 'Read, then be interrupted' }, [
        { calls: [{ tool: GET_TRACE, args: TRACE_B }] },
        { text: 'answer after the message' },
      ]);

      const writer = model.script(
        { task: 'Write the note, then be interrupted' },
        [{ calls: [{ tool: CREATE_INCIDENT_NOTE, args: INCIDENT_NOTE }] }],
      );

      const harness = await createAgentsHarness({
        model,
        fixture,
        access: { [ownerId]: [LOGS_SERVER, BACKOFFICE_SERVER] },
        root: testRecord('reader', { servers: [LOGS_SERVER] }),
      });

      try {
        // Case 1 - When: the agent is interrupted while its read call is held
        const { agentId: readerId } = await harness.sessions.start({
          ownerId,
          prompt: 'Read, then be interrupted',
          description: 'interrupted reader',
        });

        await waitFor(
          () =>
            fixtureCallsOf(fixture.callLog, {
              tool: 'get_trace',
              args: TRACE_B,
            }),
          (calls) => calls.length === 1,
          'the read call of case 1 on the fixture',
        );

        expect(
          await harness.sessions.interrupt({ agentId: readerId, ownerId }),
        ).toBe('interrupted');

        // Then: `interrupted` inside the command, the call closed, the history ends with the event
        expect((await harness.sessions.get(readerId, ownerId)).status).toBe(
          'interrupted',
        );

        await waitFor(
          () => historyOf(harness, readerId, ownerId),
          (entries) => historyLines(entries).at(-1) === 'event: interrupted',
          'the interrupted event of case 1',
        );

        await waitForTaskStatus(harness, readerId, ownerId, 'waiting');

        expect(
          historyLines(await historyOf(harness, readerId, ownerId)),
        ).toEqual([
          'task: Read, then be interrupted',
          `model_answer:  [${LOGS_SERVER}/get_trace]`,
          'tool_result: get_trace interrupted',
          'event: interrupted',
        ]);

        expect((await harness.sessions.get(readerId, ownerId)).status).toBe(
          'interrupted',
        );

        // Then: the step that took the interrupt called no model: one call until a message comes
        readHeld.release();
        expect(reader.calls).toHaveLength(1);

        // When: a message reaches the interrupted agent
        await harness.sessions.send({
          agentId: readerId,
          ownerId,
          text: 'go on',
        });

        await reader.called(2);
        await waitForTaskStatus(harness, readerId, ownerId, 'waiting');

        // Then: the message cleared the mark and the agent continued with it
        expect(reader.calls).toHaveLength(2);

        expect(inputLines(reader.calls[1]?.messages ?? []).slice(-3)).toEqual([
          `tool: mcp__${LOGS_SERVER}__get_trace`,
          'user: [event] interrupted',
          'user: go on',
        ]);

        expect((await harness.sessions.get(readerId, ownerId)).status).toBe(
          'working',
        );

        // Then: the slow server's late answer wrote no result and no second row
        expect(
          (await toolCallRowsOf(harness.db, readerId)).map(
            (call) => `${call.tool} ${call.state} ${call.outcome}`,
          ),
        ).toEqual(['get_trace done interrupted']);

        // Case 2 - When: a confirmed create_incident_note is on the wire (intent `sending`) and the agent is interrupted
        await setRootRecord(
          harness.library,
          testRecord('writer', { servers: [BACKOFFICE_SERVER] }),
        );

        const { agentId: writerId } = await harness.sessions.start({
          ownerId,
          prompt: 'Write the note, then be interrupted',
          description: 'writer',
        });

        await waitFor(
          () => harness.sessions.get(writerId, ownerId),
          (view) => view.status === 'awaiting_confirmation',
          'the confirmation request of case 2',
        );

        const request = (
          await harness.sessions.confirmations(writerId, ownerId)
        ).find((c) => c.status === 'open');

        if (request === undefined) {
          throw new Error('the writer has no confirmation request');
        }

        expect(
          await harness.sessions.resolveConfirmation({
            decisionId: request.decisionId,
            ownerId,
            approve: true,
          }),
        ).toEqual({ outcome: 'resolved' });

        await waitFor(
          () =>
            fixtureCallsOf(fixture.callLog, {
              tool: 'create_incident_note',
              args: INCIDENT_NOTE,
            }),
          (calls) => calls.length === 1,
          'the confirmed note call on the fixture',
        );

        expect(
          (await toolCallRowsOf(harness.db, writerId)).map(
            (call) => call.state,
          ),
        ).toEqual(['sending']);

        expect(
          await harness.sessions.interrupt({ agentId: writerId, ownerId }),
        ).toBe('interrupted');

        await waitFor(
          () => historyOf(harness, writerId, ownerId),
          (entries) => historyLines(entries).at(-1) === 'event: interrupted',
          'the interrupted event of case 2',
        );

        // Then: the call that may have reached the server is unknown, not interrupted, and was sent once
        expect(
          historyLines(await historyOf(harness, writerId, ownerId)),
        ).toEqual([
          'task: Write the note, then be interrupted',
          `model_answer:  [${BACKOFFICE_SERVER}/create_incident_note]`,
          'tool_result: create_incident_note unknown',
          'event: interrupted',
        ]);

        expect(
          (await toolCallRowsOf(harness.db, writerId)).map(
            (call) => `${call.state} ${call.outcome}`,
          ),
        ).toEqual(['done unknown']);

        expect(
          fixtureCallsOf(fixture.callLog, { tool: 'create_incident_note' }),
        ).toHaveLength(1);

        expect(writer.calls).toHaveLength(1);
      } finally {
        readHeld.release();
        noteSending.release();
        await harness.close();
      }
    },
    TEST_TIMEOUT_MS,
  );

  it(
    'stopping an agent stops its child and grandchild, closes their calls and confirmations, writes the stop entries, calls the model no more, and tells the parent once',
    async () => {
      // Given: P (a root) has child R; R holds its model call and has child C; C has a pending confirmation of
      // create_incident_note and an open read call; C has grandchild G whose read call is held on the fixture.
      // Each parent starts its child with its first answer
      const ownerId = await newUser();
      const library = createLibraryDouble();

      const grandchildRecord = library.add(
        testRecord('grandchild', { servers: [LOGS_SERVER] }),
      );

      const childRecord = library.add(
        testRecord('child', {
          tools: ['start_agent'],
          servers: [LOGS_SERVER, BACKOFFICE_SERVER],
          agents: [grandchildRecord],
        }),
      );

      library.add(
        testRecord('stopped', {
          tools: ['start_agent'],
          agents: [childRecord],
        }),
      );

      const fixture = createFixtureFiles();
      const grandchildRead = fixture.latch('grandchild-read');
      fixture.setFaults([holdCall('get_trace', TRACE_A, grandchildRead)]);
      const stoppedHeld = createLatch();
      const model = createScriptedModel();

      const parent = model.script(
        { task: 'Parent of the stopped agent' },
        [
          {
            calls: [
              startAgent({
                agent: 'stopped',
                description: 'stopped',
                prompt: 'Agent to stop',
              }),
            ],
          },
        ],
        { thereafter: { text: 'noted' } },
      );

      const stoppedScript = model.script({ task: 'Agent to stop' }, [
        {
          calls: [
            startAgent({
              agent: 'child',
              description: 'child',
              prompt: 'Child of the stopped agent',
            }),
          ],
        },
        { text: 'never reported', latch: stoppedHeld },
      ]);

      const childScript = model.script({ task: 'Child of the stopped agent' }, [
        {
          calls: [
            startAgent({
              agent: 'grandchild',
              description: 'grandchild',
              prompt: 'Grandchild of the stopped agent',
            }),
          ],
        },
        {
          calls: [
            { tool: CREATE_INCIDENT_NOTE, args: INCIDENT_NOTE },
            { tool: GET_TRACE, args: TRACE_B },
          ],
        },
      ]);

      const grandchildScript = model.script(
        { task: 'Grandchild of the stopped agent' },
        [{ calls: [{ tool: GET_TRACE, args: TRACE_A }] }],
      );

      const harness = await createAgentsHarness({
        model,
        fixture,
        access: { [ownerId]: [LOGS_SERVER, BACKOFFICE_SERVER] },
        library,
        root: testRecord('parent', { tools: ['start_agent'] }),
      });

      try {
        const { agentId: parentId } = await harness.sessions.start({
          ownerId,
          prompt: 'Parent of the stopped agent',
          description: 'parent',
        });

        await parent.called(2);
        await waitForTaskStatus(harness, parentId, ownerId, 'waiting');
        const stoppedId = await startedChild(harness, parentId);
        await stoppedHeld.reached();
        const childId = await startedChild(harness, stoppedId);

        await waitFor(
          () => harness.sessions.get(childId, ownerId),
          (view) => view.status === 'awaiting_confirmation',
          'the confirmation request of the child',
        );

        const grandchildId = await startedChild(harness, childId);

        await waitFor(
          () =>
            fixtureCallsOf(fixture.callLog, {
              tool: 'get_trace',
              args: TRACE_A,
            }),
          (calls) => calls.length === 1,
          'the grandchild read call on the fixture',
        );

        expect(
          (await harness.sessions.confirmations(parentId, ownerId))
            .filter((c) => c.status === 'open')
            .map(
              (request) =>
                `${request.agentId} ${request.server}/${request.tool} ${JSON.stringify(request.args, Object.keys(INCIDENT_NOTE))}`,
            ),
        ).toEqual([
          `${childId} ${BACKOFFICE_SERVER}/create_incident_note ${JSON.stringify(INCIDENT_NOTE)}`,
        ]);

        // When: R is stopped
        const stoppedIds = await harness.sessions.stop({
          agentId: stoppedId,
          ownerId,
        });

        // Then: R, C and G are stopped inside the command, with C's confirmation question task, and the confirmation is no longer pending
        expect(stoppedIds.slice(0, 2)).toEqual([stoppedId, childId]);
        expect(stoppedIds).toHaveLength(4);
        expect(stoppedIds).toContain(grandchildId);

        const statuses = await Promise.all(
          [stoppedId, childId, grandchildId].map(
            async (id) => (await harness.sessions.get(id, ownerId)).status,
          ),
        );

        expect(statuses).toEqual(['stopped', 'stopped', 'stopped']);

        expect(
          (await harness.sessions.confirmations(parentId, ownerId)).filter(
            (c) => c.status === 'open',
          ),
        ).toEqual([]);

        // When: the held calls are released and the workers run again (the parent wakes on R's notice)
        stoppedHeld.open();
        grandchildRead.release();
        await parent.called(3);
        await waitForTaskStatus(harness, parentId, ownerId, 'waiting');

        // Then: the stopped tree called the model no more (R and C made one call each to start their child)
        expect([
          stoppedScript.calls.length,
          childScript.calls.length,
          grandchildScript.calls.length,
        ]).toEqual([2, 2, 1]);

        // Then: R's history ends with `stopped`; C and G show their open calls closed and `stopped_with_parent`
        expect(
          historyLines(await historyOf(harness, stoppedId, ownerId)),
        ).toEqual([
          'task: Agent to stop',
          'model_answer:  [start_agent]',
          'tool_result: start_agent success',
          'event: stopped',
        ]);

        expect(
          historyLines(await historyOf(harness, childId, ownerId)),
        ).toEqual([
          'task: Child of the stopped agent',
          'model_answer:  [start_agent]',
          'tool_result: start_agent success',
          `model_answer:  [${BACKOFFICE_SERVER}/create_incident_note, ${LOGS_SERVER}/get_trace]`,
          'tool_result: create_incident_note interrupted',
          'tool_result: get_trace interrupted',
          'event: stopped_with_parent',
        ]);

        expect(
          historyLines(await historyOf(harness, grandchildId, ownerId)),
        ).toEqual([
          'task: Grandchild of the stopped agent',
          `model_answer:  [${LOGS_SERVER}/get_trace]`,
          'tool_result: get_trace interrupted',
          'event: stopped_with_parent',
        ]);

        // Then: the confirmed action never reached the server
        expect(
          fixtureCallsOf(fixture.callLog, { tool: 'create_incident_note' }),
        ).toEqual([]);

        // Then: R's parent was told once, with the status `stopped`
        expect(
          noticeSummaries(
            await childNoticesOf(harness.db, parentId, stoppedId),
          ),
        ).toEqual(['stopped']);

        // Then: stopping R again stops nothing
        expect(
          await harness.sessions.stop({ agentId: stoppedId, ownerId }),
        ).toEqual([]);
      } finally {
        stoppedHeld.open();
        grandchildRead.release();
        await harness.close();
      }
    },
    TEST_TIMEOUT_MS,
  );

  it(
    'a mutating call sends nothing and shows the user one request with agent, tool and arguments; approving it after the server restarted on another instance sends the call exactly once and the agent continues',
    async () => {
      // Given: a writer awaiting confirmation of create_incident_note on the first instance
      const ownerId = await newUser();
      const fixture = createFixtureFiles();
      const model = createScriptedModel();

      const writer = model.script({ task: 'Write the note across a restart' }, [
        { calls: READ_THEN_NOTE },
        { text: 'report after the note' },
      ]);

      const options = {
        model,
        fixture,
        library: createLibraryDouble(),
        access: { [ownerId]: [LOGS_SERVER, BACKOFFICE_SERVER] },
        root: testRecord('writer', {
          servers: [LOGS_SERVER, BACKOFFICE_SERVER],
        }),
      };

      const first = await createAgentsHarness(options);
      let firstOpen = true;
      let second: AgentsHarness | undefined;

      try {
        const { agentId, decisionId } = await startWriterUntilConfirmation(
          first,
          {
            ownerId,
            prompt: 'Write the note across a restart',
          },
        );

        // Then: nothing of the mutating call reached its server, and the user sees one request - the agent, the
        // tool, its server and the arguments
        expect(
          fixtureCallsOf(fixture.callLog, { tool: 'create_incident_note' }),
        ).toEqual([]);

        expect(
          (await first.sessions.confirmations(agentId, ownerId)).filter(
            (c) => c.status === 'open',
          ),
        ).toMatchObject([
          {
            agentId,
            description: 'writer',
            kind: 'agents.tool_confirmation',
            server: BACKOFFICE_SERVER,
            tool: 'create_incident_note',
            args: INCIDENT_NOTE,
          },
        ]);

        // When: the first instance stops (its fixture process too) and a second one starts over the same database and the same registry rows
        await first.close();
        firstOpen = false;
        second = await createAgentsHarness(options);

        // Then: the request still waits there
        expect(
          (await second.sessions.confirmations(agentId, ownerId))
            .filter((c) => c.status === 'open')
            .map((open) => open.decisionId),
        ).toEqual([decisionId]);

        // Then: no tool of this part lets the user edit the arguments; the request stays open
        await expect(
          second.sessions.resolveConfirmation({
            decisionId,
            ownerId,
            approve: true,
            args: { ...INCIDENT_NOTE, text: 'edited' },
          }),
        ).rejects.toMatchObject({ code: 'INVALID_ARGUMENTS' });

        expect(
          (await second.sessions.confirmations(agentId, ownerId))
            .filter((c) => c.status === 'open')
            .map((open) => open.decisionId),
        ).toEqual([decisionId]);

        // When: the user approves on the second instance
        expect(
          await second.sessions.resolveConfirmation({
            decisionId,
            ownerId,
            approve: true,
          }),
        ).toEqual({ outcome: 'resolved' });

        await writer.called(2);
        await waitForTaskStatus(second, agentId, ownerId, 'waiting');

        // Then: the action reached the server exactly once, with the arguments shown to the user
        expect(
          fixtureCallsOf(fixture.callLog, { tool: 'create_incident_note' }),
        ).toHaveLength(1);

        expect(
          fixtureCallsOf(fixture.callLog, {
            tool: 'create_incident_note',
            args: INCIDENT_NOTE,
          }),
        ).toHaveLength(1);

        expect(await auditLinesOf(second, agentId)).toEqual([
          `${LOGS_SERVER}/get_trace done success timed`,
          `${BACKOFFICE_SERVER}/create_incident_note done success timed`,
        ]);

        // Then: the agent continued with the result and reported
        expect(historyLines(await historyOf(second, agentId, ownerId))).toEqual(
          [
            'task: Write the note across a restart',
            `model_answer:  [${LOGS_SERVER}/get_trace, ${BACKOFFICE_SERVER}/create_incident_note]`,
            'tool_result: get_trace success',
            'tool_result: create_incident_note success',
            'model_answer: report after the note []',
          ],
        );

        expect(inputLines(writer.calls[1]?.messages ?? [])).toEqual([
          'user: Write the note across a restart',
          `assistant:  [mcp__${LOGS_SERVER}__get_trace, mcp__${BACKOFFICE_SERVER}__create_incident_note]`,
          `tool: mcp__${LOGS_SERVER}__get_trace, mcp__${BACKOFFICE_SERVER}__create_incident_note`,
        ]);

        // Then: a second approval sends nothing more
        expect(
          await second.sessions.resolveConfirmation({
            decisionId,
            ownerId,
            approve: true,
          }),
        ).toEqual({ outcome: 'already_resolved' });

        expect(
          fixtureCallsOf(fixture.callLog, { tool: 'create_incident_note' }),
        ).toHaveLength(1);

        expect(writer.calls).toHaveLength(2);
      } finally {
        await closeAll([
          ...(firstOpen ? [first] : []),
          ...(second === undefined ? [] : [second]),
        ]);
      }
    },
    TEST_TIMEOUT_MS,
  );

  it(
    'rejecting sends nothing, records the rejection and the agent continues',
    async () => {
      // Given: a writer awaiting confirmation of create_incident_note
      const ownerId = await newUser();
      const fixture = createFixtureFiles();
      const model = createScriptedModel();

      const writer = model.script(
        { task: 'Write the note, then be rejected' },
        [{ calls: READ_THEN_NOTE }, { text: 'report after the rejection' }],
      );

      const harness = await createAgentsHarness({
        model,
        fixture,
        access: { [ownerId]: [LOGS_SERVER, BACKOFFICE_SERVER] },
        root: testRecord('writer', {
          servers: [LOGS_SERVER, BACKOFFICE_SERVER],
        }),
      });

      try {
        const { agentId, decisionId } = await startWriterUntilConfirmation(
          harness,
          {
            ownerId,
            prompt: 'Write the note, then be rejected',
          },
        );

        // When: the user rejects the request
        expect(
          await harness.sessions.resolveConfirmation({
            decisionId,
            ownerId,
            approve: false,
          }),
        ).toEqual({ outcome: 'resolved' });

        await writer.called(2);
        await waitForTaskStatus(harness, agentId, ownerId, 'waiting');

        // Then: nothing reached the server and the call is `rejected`
        expect(
          fixtureCallsOf(fixture.callLog, { tool: 'create_incident_note' }),
        ).toEqual([]);

        expect(await auditLinesOf(harness, agentId)).toEqual([
          `${LOGS_SERVER}/get_trace done success timed`,
          `${BACKOFFICE_SERVER}/create_incident_note done rejected timed`,
        ]);

        // Then: the next model call holds the rejection, and the agent went on to its report
        const noteCallId = writer.calls[0]?.toolCallIds[1];

        expect(
          toolOutputOf(writer.calls[1]?.messages ?? [], noteCallId),
        ).toContain('[rejected]');

        expect(
          historyLines(await historyOf(harness, agentId, ownerId)),
        ).toEqual([
          'task: Write the note, then be rejected',
          `model_answer:  [${LOGS_SERVER}/get_trace, ${BACKOFFICE_SERVER}/create_incident_note]`,
          'tool_result: get_trace success',
          'tool_result: create_incident_note rejected',
          'model_answer: report after the rejection []',
        ]);

        expect(
          (await harness.sessions.confirmations(agentId, ownerId)).filter(
            (c) => c.status === 'open',
          ),
        ).toEqual([]);
      } finally {
        await harness.close();
      }
    },
    TEST_TIMEOUT_MS,
  );

  it(
    'a step lost after the intent leaves the mutating call unknown and sent at most once, runs the open read call once more and delivers the message once',
    async () => {
      // Given: on instance A (one slot, a sweeper that never passes again) a writer
      // whose one answer is create_incident_note, then a read call; the note is held on the fixture
      const ownerId = await newUser();
      const fixture = createFixtureFiles();
      const noteHeld = fixture.latch('note-held');
      // The second note call - the interrupted writer's - is held on its own latch (the interruption)
      const interruptedNoteHeld = fixture.latch('interrupted-note-held');

      fixture.setFaults([
        holdCall('create_incident_note', INCIDENT_NOTE, noteHeld),
        holdCall(
          'create_incident_note',
          INCIDENT_NOTE,
          interruptedNoteHeld,
          [2],
        ),
      ]);

      const model = createScriptedModel();

      const writer = model.script(
        { task: 'Write the note, then lose the step' },
        [
          {
            calls: [
              { tool: CREATE_INCIDENT_NOTE, args: INCIDENT_NOTE },
              { tool: GET_TRACE, args: TRACE_A },
            ],
          },
          { text: 'report after the lost step' },
        ],
      );

      const interruptedWriter = model.script(
        { task: 'Write the note, then be interrupted on the wire' },
        [
          { calls: [{ tool: CREATE_INCIDENT_NOTE, args: INCIDENT_NOTE }] },
          { text: 'report after the interruption' },
        ],
      );

      const options = {
        model,
        fixture,
        library: createLibraryDouble(),
        access: { [ownerId]: [LOGS_SERVER, BACKOFFICE_SERVER] },
        root: testRecord('writer', {
          servers: [LOGS_SERVER, BACKOFFICE_SERVER],
        }),
      };

      const harnesses: AgentsHarness[] = [];

      try {
        const zombie = await createAgentsHarness({
          ...options,
          runtimeConfig: ZOMBIE_RUNTIME,
        });

        harnesses.push(zombie);

        const { agentId, decisionId } = await startWriterUntilConfirmation(
          zombie,
          {
            ownerId,
            prompt: 'Write the note, then lose the step',
          },
        );

        // Given: a user message waits while the call awaits its decision; the approval starts the step
        // on A, whose intent is written and whose note is on the wire
        await zombie.sessions.send({
          agentId,
          ownerId,
          text: 'message before the loss',
        });

        expect(
          await zombie.sessions.resolveConfirmation({
            decisionId,
            ownerId,
            approve: true,
          }),
        ).toEqual({ outcome: 'resolved' });

        await waitFor(
          () =>
            fixtureCallsOf(fixture.callLog, {
              tool: 'create_incident_note',
              args: INCIDENT_NOTE,
            }),
          (calls) => calls.length === 1,
          'the confirmed note call on the fixture',
        );

        expect(
          (await toolCallRowsOf(zombie.db, agentId)).map(
            (call) => `${call.tool} ${call.state}`,
          ),
        ).toEqual(['create_incident_note sending', 'get_trace requested']);

        // When: instance B starts, requeues the step no step of its own runs, and takes it (A's only slot is held)
        const restarted = await createAgentsHarness(options);
        harnesses.push(restarted);
        await writer.called(2);
        await waitForTaskStatus(restarted, agentId, ownerId, 'waiting');

        // Then: B ran the step as one resumed after a loss
        expect(
          stepLogsOf(restarted, agentId, 'step started').some(
            (record) => record.fields.resumedAfterLoss === true,
          ),
        ).toBe(true);

        // Then: the mutating call is `unknown` and reached the server once - the zombie's call; B sent none.
        // The open read call ran after the loss once, with one result and one audit row
        expect(
          fixtureCallsOf(fixture.callLog, { tool: 'create_incident_note' }),
        ).toHaveLength(1);

        expect(
          fixtureCallsOf(fixture.callLog, { tool: 'get_trace', args: TRACE_A }),
        ).toHaveLength(1);

        expect(await auditLinesOf(restarted, agentId)).toEqual([
          `${BACKOFFICE_SERVER}/create_incident_note done unknown timed`,
          `${LOGS_SERVER}/get_trace done success timed`,
        ]);

        // Then: the message stands in the history once, after the results; the agent reported
        const expectedHistory = [
          'task: Write the note, then lose the step',
          `model_answer:  [${BACKOFFICE_SERVER}/create_incident_note, ${LOGS_SERVER}/get_trace]`,
          'tool_result: create_incident_note unknown',
          'tool_result: get_trace success',
          'user_message: message before the loss',
          'model_answer: report after the lost step []',
        ];

        expect(
          historyLines(await historyOf(restarted, agentId, ownerId)),
        ).toEqual(expectedHistory);

        const noteCallId = writer.calls[0]?.toolCallIds[0];

        expect(
          toolOutputOf(writer.calls[1]?.messages ?? [], noteCallId),
        ).toContain(`[unknown]\n${LOST_ANSWER}`);

        // When: the zombie's held call answers
        noteHeld.release();

        await waitFor(
          () =>
            stepLogsOf(
              zombie,
              agentId,
              'step result rejected: the attempt is no longer current',
            ),
          (records) => records.length === 1,
          'the zombie step result to be rejected',
        );

        // Then: its late result is not written: the same rows, the same history, still one call on the server
        expect(await auditLinesOf(restarted, agentId)).toEqual([
          `${BACKOFFICE_SERVER}/create_incident_note done unknown timed`,
          `${LOGS_SERVER}/get_trace done success timed`,
        ]);

        expect(
          historyLines(await historyOf(restarted, agentId, ownerId)),
        ).toEqual(expectedHistory);

        expect(
          fixtureCallsOf(fixture.callLog, { tool: 'create_incident_note' }),
        ).toHaveLength(1);

        expect(writer.calls).toHaveLength(2);

        // Given: the zombie, whose slot is free now, runs no more steps - a step it claimed would be requeued as
        // lost by the sweeper of B, and its repeat would spend the script's next answer
        await zombie.runtime.stop();

        // When (the interruption): another writer's confirmed note is on the wire and the agent is interrupted
        const interrupted = await startWriterUntilConfirmation(restarted, {
          ownerId,
          prompt: 'Write the note, then be interrupted on the wire',
        });

        expect(
          await restarted.sessions.resolveConfirmation({
            decisionId: interrupted.decisionId,
            ownerId,
            approve: true,
          }),
        ).toEqual({ outcome: 'resolved' });

        await waitFor(
          () =>
            fixtureCallsOf(fixture.callLog, { tool: 'create_incident_note' }),
          (calls) => calls.length === 2,
          'the interrupted writer note call on the fixture',
        );

        expect(
          await restarted.sessions.interrupt({
            agentId: interrupted.agentId,
            ownerId,
          }),
        ).toBe('interrupted');

        await waitFor(
          () => historyOf(restarted, interrupted.agentId, ownerId),
          (entries) => historyLines(entries).at(-1) === 'event: interrupted',
          'the interrupted event of the second writer',
        );

        await restarted.sessions.send({
          agentId: interrupted.agentId,
          ownerId,
          text: 'go on',
        });

        await interruptedWriter.called(2);

        // Then: the note is unknown, was not sent again, and the model reads the same text of the lost answer
        expect(
          historyLines(
            await historyOf(restarted, interrupted.agentId, ownerId),
          ).slice(0, 4),
        ).toEqual([
          'task: Write the note, then be interrupted on the wire',
          `model_answer:  [${BACKOFFICE_SERVER}/create_incident_note]`,
          'tool_result: create_incident_note unknown',
          'event: interrupted',
        ]);

        expect(
          fixtureCallsOf(fixture.callLog, { tool: 'create_incident_note' }),
        ).toHaveLength(2);

        expect(
          toolOutputOf(
            interruptedWriter.calls[1]?.messages ?? [],
            interruptedWriter.calls[0]?.toolCallIds[0],
          ),
        ).toContain(`[unknown]\n${LOST_ANSWER}`);
      } finally {
        noteHeld.release();
        interruptedNoteHeld.release();
        await closeAll(harnesses);
      }
    },
    TEST_TIMEOUT_MS,
  );

  it(
    'a failing MCP server becomes a transport_failure result in the history and the agent carries on',
    async () => {
      // Given: the `logs` server drops the connection on the agent's first read call; the agent reads again afterwards
      const ownerId = await newUser();
      const fixture = createFixtureFiles();

      fixture.setFaults([
        {
          tool: 'get_trace',
          argsHash: argsHash(TRACE_A),
          occurrences: [1],
          mode: 'drop_connection',
        },
      ]);

      const model = createScriptedModel();

      const reader = model.script({ task: 'Read from a failing server' }, [
        { calls: [{ tool: GET_TRACE, args: TRACE_A }] },
        { calls: [{ tool: GET_TRACE, args: TRACE_B }] },
        { text: 'report after the failure' },
      ]);

      const harness = await createAgentsHarness({
        model,
        fixture,
        access: { [ownerId]: [LOGS_SERVER] },
        root: testRecord('reader', { servers: [LOGS_SERVER] }),
      });

      try {
        // When: the agent's read call takes its server down
        const { agentId } = await harness.sessions.start({
          ownerId,
          prompt: 'Read from a failing server',
          description: 'reader',
        });

        await reader.called(3);
        await waitForTaskStatus(harness, agentId, ownerId, 'waiting');

        // Then: the call reached the server, which dropped the connection on it; the call is a transport failure with its reason
        expect(
          fixtureCallsOf(fixture.callLog, {
            tool: 'get_trace',
            args: TRACE_A,
          }).map((entry) => entry.mode),
        ).toEqual(['drop_connection']);

        expect(await auditLinesOf(harness, agentId)).toEqual([
          `${LOGS_SERVER}/get_trace done transport_failure timed`,
          `${LOGS_SERVER}/get_trace done success timed`,
        ]);

        expect(
          harness.logs
            .filter(
              (record) =>
                record.message === 'tool call finished' &&
                record.fields.tool === 'get_trace',
            )
            .map(
              (record) =>
                `${String(record.fields.outcome)} ${String(record.fields.reason)}`,
            ),
        ).toEqual(['transport_failure connection_lost', 'success null']);

        // Then: the task did not fail; the next model call holds the failure, and the agent went on
        expect((await harness.sessions.get(agentId, ownerId)).status).toBe(
          'working',
        );

        const failedCallId = reader.calls[0]?.toolCallIds[0];

        expect(
          toolOutputOf(reader.calls[1]?.messages ?? [], failedCallId),
        ).toContain('[transport_failure]');

        expect(
          historyLines(await historyOf(harness, agentId, ownerId)),
        ).toEqual([
          'task: Read from a failing server',
          `model_answer:  [${LOGS_SERVER}/get_trace]`,
          'tool_result: get_trace transport_failure',
          `model_answer:  [${LOGS_SERVER}/get_trace]`,
          'tool_result: get_trace success',
          'model_answer: report after the failure []',
        ]);
      } finally {
        await harness.close();
      }
    },
    TEST_TIMEOUT_MS,
  );
});
