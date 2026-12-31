import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  createLatch,
  type ScriptedToolCall,
} from '@overture-os/agents/testing';
import {
  AGENTS_BRIEF_CONFIRMATION,
  AgentTasksViewSchema,
  type ConversationView,
  type CreateRecordBody,
} from '@overture-os/contracts';
import { waitFor } from '@overture-os/db/testing';

import { runModel } from './support/access';
import { chatApi, expectBody, expectError } from './support/api';
import { createTestApp, type TestApp } from './support/createTestApp';
import {
  deepAgentBody,
  getRecord,
  listLibrary,
  recordName,
} from './support/library';
import {
  briefTask,
  createArgs,
  pendingCardOf,
  recordToolCall,
  treeOf,
} from './support/record-tools';
import { openSuiteRows, type SuiteRows } from './support/suite-rows';

const TEST_TIMEOUT_MS = 300_000;

const MODEL = runModel('haiku-journey');
const TITLE = 'A deep agent from the chat';

const ASK = 'Make a deep agent for log review: gather and answer';
const CREATED = 'The deep agent is created.';
const RUN_REQUEST = "run it on last night's logs";
const STARTED = 'Started the review.';
const QUESTION = "What was in last night's logs?";

/** The deep agent's tasks, one per subagent. */
const DEEP_TASKS = ["Gather last night's logs", 'Write the answer'] as const;
const GATHER = 'gather';
const ANSWER = 'answer';
const GATHER_TASK = "Collect last night's logs and list the errors";
const ANSWER_TASK = 'Write the answer from the collected logs';
const GATHER_REPORT = 'There were three payment errors overnight.';

const ANSWER_REPORT =
  'There were three payment errors overnight, all at 03:10 UTC; the cause is a gateway timeout.';

let harness: TestApp;
let suiteRows: SuiteRows | undefined;
let newUser: SuiteRows['newUser'];

function taskCreate(subject: string): ScriptedToolCall {
  return {
    tool: 'task_create',
    args: { subject, description: `Description: ${subject}` },
  };
}

function taskUpdate(taskId: number, status: string): ScriptedToolCall {
  return { tool: 'task_update', args: { taskId, status } };
}

function delegate(subagentType: string, description: string): ScriptedToolCall {
  return {
    tool: 'task',
    args: { subagentType, description },
  };
}

/** A subagent's one `task` entry: the brief of the deep agent's start as labelled lines, then the description. */
function assignment(description: string): string {
  return `Question: ${QUESTION}\n\n${description}`;
}

/** The deep agent "Log review": subagents "gather" and "answer", the second final. */
function journeyBody(name: string): CreateRecordBody {
  const body = deepAgentBody(name, MODEL, [
    { name: GATHER, description: 'Gathers logs' },
    {
      name: ANSWER,
      description: 'Writes the answer from what was gathered',
    },
  ]);

  return { ...body, content: { ...body.content, finalSubagent: ANSWER } };
}

describe('deep-agents / agent-types - a deep agent made in chat is the same record the runtime starts, and its task list and report come back through the API', () => {
  beforeAll(async () => {
    harness = await createTestApp({ workers: true });
    harness.model.completeText({ text: TITLE });

    suiteRows = await openSuiteRows(() => harness, {
      model: MODEL,
      role: 'records-journey',
    });

    newUser = suiteRows.newUser;
  }, TEST_TIMEOUT_MS);

  afterAll(async () => {
    if (harness === undefined) return;

    try {
      await suiteRows?.close();
    } finally {
      await harness.close();
    }
  }, TEST_TIMEOUT_MS);

  // E2E-1: describe a deep agent in chat -> confirm the card -> it is in the library -> start it by brief -> its task list
  //   is readable -> the report is the answer
  // Catches: a deep agent that the chat creates but the runtime cannot start (the saved content differs from what `resolveStart` snapshots), a route that does not give the deep agent's
  //   tasks to its owner, an answer that is not the final subagent's report.
  it(
    "E2E-1: a deep agent described in chat is created through the card, is the record the runtime starts by brief, and shows its task list and its final subagent's report through the API",
    async () => {
      const user = await newUser();
      const other = await newUser();
      const api = chatApi(harness.app, user);
      const name = recordName('Log review');
      const gatherHeld = createLatch();
      let createdId: string | undefined;

      harness.model.script(
        { task: ASK },
        [
          {
            calls: [
              recordToolCall('create_record', createArgs(journeyBody(name))),
            ],
          },
          { text: CREATED },
          () => ({
            calls: [
              {
                tool: 'start_deep_agent',
                args: {
                  deepAgent: name,
                  question: QUESTION,
                  boundaries: '',
                  result: '',
                },
              },
            ],
          }),
          { text: STARTED },
        ],
        { thereafter: { text: 'Accepted.' } },
      );

      harness.model.script(
        { task: briefTask(QUESTION) },
        [
          { calls: [taskCreate(DEEP_TASKS[0]), taskCreate(DEEP_TASKS[1])] },
          {
            calls: [
              taskUpdate(1, 'in_progress'),
              delegate(GATHER, GATHER_TASK),
            ],
          },
          {
            calls: [
              taskUpdate(1, 'completed'),
              taskUpdate(2, 'in_progress'),
              delegate(ANSWER, ANSWER_TASK),
            ],
          },
          { calls: [taskUpdate(2, 'completed')] },
        ],
        { thereafter: { text: 'Done.' } },
      );

      harness.model.script({ task: assignment(GATHER_TASK) }, [
        { latch: gatherHeld, text: GATHER_REPORT },
      ]);

      harness.model.script({ task: assignment(ANSWER_TASK) }, [
        { text: ANSWER_REPORT },
      ]);

      try {
        const { id: threadId } = await api.createThread();
        await api.send(threadId, ASK);

        const waiting = await waitFor(
          () => api.history(threadId),
          (view) => pendingCardOf(view) !== undefined,
          'the card of the deep agent',
        );

        const pending = pendingCardOf(waiting);
        if (pending === undefined) throw new Error('no card');

        expect(waiting.decisions).toHaveLength(1);

        expect(pending.card).toMatchObject({
          action: 'create',
          kind: 'deep_agent',
          previous: null,
          next: {
            name,
            content: {
              finalSubagent: ANSWER,
              selfLearning: false,
              subagents: [{ name: GATHER }, { name: ANSWER }],
            },
          },
        });

        expect(
          (await listLibrary(harness.app, user)).map((record) => record.name),
        ).not.toContain(name);

        // 3. approved: the record is in the library with the card's id
        expect(
          await api.decide(pending.decision.decisionId, { approve: true }),
        ).toEqual({ outcome: 'resolved' });

        await waitFor(
          () => api.history(threadId),
          (view) =>
            view.chat.status === 'idle' &&
            view.entries.some(
              (entry) =>
                entry.kind === 'model_answer' && entry.content.text === CREATED,
            ),
          'the answer after the save',
        );

        createdId = pending.card.recordId;
        const record = await getRecord(harness.app, user, createdId);

        expect(record).toMatchObject({
          id: createdId,
          kind: 'deep_agent',
          version: 1,
          name,
        });

        expect(
          record.kind === 'deep_agent' && record.content.selfLearning,
        ).toBe(false);

        // 4. the brief waits and no deep agent exists; confirmed, exactly one deep agent of the record's version with the brief as its first task
        await api.send(threadId, RUN_REQUEST);

        const briefWaiting = await waitFor(
          () => api.history(threadId),
          (view) =>
            view.decisions.some(
              (decision) =>
                decision.kind === AGENTS_BRIEF_CONFIRMATION &&
                decision.status === 'open',
            ),
          'the brief',
        );

        expect(briefWaiting.agents).toEqual([]);

        const brief = briefWaiting.decisions.find(
          (decision) => decision.kind === AGENTS_BRIEF_CONFIRMATION,
        );

        if (brief === undefined) throw new Error('no brief');

        expect(await api.decide(brief.decisionId, { approve: true })).toEqual({
          outcome: 'resolved',
        });

        const running = await waitFor(
          () => api.history(threadId),
          (view: ConversationView) =>
            treeOf(view.agents).some(
              (agent) => agent.origin?.recordId === createdId,
            ),
          'the deep agent',
        );

        const deepAgents = treeOf(running.agents).filter(
          (agent) =>
            agent.origin?.recordId === createdId &&
            agent.origin?.subagent === null,
        );

        expect(deepAgents.map((agent) => agent.origin?.version)).toEqual([1]);
        const deepAgent = deepAgents[0];
        if (deepAgent === undefined) throw new Error('no deep agent');

        const [firstEntry] = (await api.agentPage(deepAgent.agentId)).entries;

        expect(firstEntry?.kind === 'task' && firstEntry.content.text).toBe(
          briefTask(QUESTION),
        );

        // 5. the deep agent's tasks and its delegation while "gather" works, 404 to another user; then both tasks and both delegations completed, "gather" with its answer
        const tasksOf = () =>
          expectBody(
            api.raw('get', `/agents/${deepAgent.agentId}/tasks`),
            200,
            AgentTasksViewSchema,
          );

        const working = await waitFor(
          tasksOf,
          (list) =>
            list.tasks.map((task) => task.status).join() ===
              'in_progress,pending' && list.delegations.length === 1,
          'the task list and the delegation while the gather subagent works',
        );

        expect(
          working.tasks.map(({ id, subject }) => ({ id, subject })),
        ).toEqual([
          { id: 1, subject: DEEP_TASKS[0] },
          { id: 2, subject: DEEP_TASKS[1] },
        ]);

        const [gathering] = working.delegations;

        expect(gathering).toEqual({
          agentId: expect.any(String),
          subagent: GATHER,
          item: GATHER_TASK,
          status: 'running',
          answer: null,
          reason: null,
        });

        // The row's agent is the subagent of the deep agent's tree, not the deep agent itself
        expect(
          treeOf((await api.history(threadId)).agents).find(
            (agent) => agent.agentId === gathering?.agentId,
          )?.origin?.subagent,
        ).toBe(GATHER);

        const foreign = await expectError(
          chatApi(harness.app, other).raw(
            'get',
            `/agents/${deepAgent.agentId}/tasks`,
          ),
          404,
        );

        expect(foreign.errorCode).toBe('AGENT_NOT_FOUND');
        gatherHeld.open();

        const done = await waitFor(
          tasksOf,
          (list) =>
            list.tasks.map((task) => task.status).join() ===
              'completed,completed' &&
            list.delegations.map((delegation) => delegation.status).join() ===
              'completed,completed',
          'both tasks and both delegations completed',
        );

        expect(
          done.delegations.map(({ subagent, item, answer }) => ({
            subagent,
            item,
            answer,
          })),
        ).toEqual([
          { subagent: GATHER, item: GATHER_TASK, answer: GATHER_REPORT },
          { subagent: ANSWER, item: ANSWER_TASK, answer: ANSWER_REPORT },
        ]);

        // 6. the conversation's answer is the final subagent's report, literally, and the deep agent finished
        const answered = await waitFor(
          () => api.history(threadId),
          (view) =>
            view.entries.some(
              (entry) =>
                entry.kind === 'child_report' &&
                entry.content.agentId === deepAgent.agentId,
            ),
          'the report of the deep agent',
        );

        const report = answered.entries.find(
          (entry) =>
            entry.kind === 'child_report' &&
            entry.content.agentId === deepAgent.agentId,
        );

        expect(report?.kind === 'child_report' && report.content).toMatchObject(
          {
            status: 'completed',
            text: ANSWER_REPORT,
          },
        );

        expect(
          treeOf(answered.agents).find(
            (agent) => agent.agentId === deepAgent.agentId,
          )?.status,
        ).toBe('completed');
      } finally {
        gatherHeld.open();
      }
    },
    TEST_TIMEOUT_MS,
  );
});
