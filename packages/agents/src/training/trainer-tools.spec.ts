import { describe, expect, it } from 'vitest';

import { createLogger } from '@overture-os/common';

import type { OutsideAgentTool, ToolCaller } from '../tools/tool';

import { createTrainerTools } from './trainer-tools';

/** A UUID numbered `n`. */
function uuid(n: number): string {
  return `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
}

const BASE_REPLAY = uuid(1);
const ATTEMPT_REPLAY = uuid(2);
const PAST_TASK = uuid(3);
const FOREIGN_REPLAY = uuid(4);
const FOREIGN_CHAT = uuid(5);
const TEST_WITH_DOCUMENT = uuid(6);
const TEST_WITHOUT_DOCUMENT = uuid(7);

const DOCUMENT = 7;

/** Two trainings of one agent, each with its own replays. */
const TRAININGS = [
  {
    id: 'training',
    baseReplays: [{ replayId: BASE_REPLAY }],
    attempts: [{ pairs: [{ replayId: null }, { replayId: ATTEMPT_REPLAY }] }],
  },
  {
    id: 'other-training',
    baseReplays: [{ replayId: FOREIGN_REPLAY }],
    attempts: [],
  },
].map((training) => ({
  ...training,
  agentId: 'agent',
  baseVersionId: 'base',
  description: null,
  tests: [TEST_WITH_DOCUMENT, TEST_WITHOUT_DOCUMENT].map((runId) => ({
    task: 'Count the errors',
    expected: '42',
    rounds: [{ runId, judgeRunId: null, verdict: 'passed', reason: 'Right' }],
  })),
}));

const tools = createTrainerTools({
  trainingRows: {
    find: async (id: string) => TRAININGS.find((row) => row.id === id),
  },
  agentRows: {
    findVersion: async () => ({
      kind: 'deep_agent',
      number: 1,
      content: {
        prompt: 'Investigate failures',
        servers: [],
        model: null,
        maxTurns: 20,
        subagents: [
          {
            name: 'Analyst',
            description: 'Analyze failures',
            prompt: 'Find the cause',
            servers: [],
            model: null,
            maxTurns: 20,
            maxRuns: 3,
          },
        ],
        finalSubagent: null,
      },
    }),
  },
  conversationRows: {
    pastTasks: async (
      _agentId: string,
      { conversationId }: { conversationId: string },
    ) => (conversationId === PAST_TASK ? [{ id: PAST_TASK }] : []),
    serversCalled: async () => [],
    findMany: async () => [],
  },
  history: { after: async () => [] },
  tasks: {
    listTree: async () => [],
    get: async () => ({
      status: 'completed',
      result: { report: 'There are 42 errors', document: null },
      failure: null,
    }),
  },
  access: { tools: async () => ({ kind: 'allowed', allows: () => true }) },
  registry: { declaredMcpTools: async () => [] },
  // Every run has the document, those of other trainings and users too: only the trainer's check keeps them closed.
  documentRows: {
    latestReport: async (runId: string) =>
      runId === TEST_WITHOUT_DOCUMENT
        ? undefined
        : { id: DOCUMENT, title: 'Report' },
    findInNotepad: async ({ runId }: { runId: string }, id: number) =>
      id === DOCUMENT
        ? { id, title: 'Report', text: `of ${runId}` }
        : undefined,
  },
  settingsRows: {
    read: async () => ({
      value: {
        storeFromChars: 50_000,
        previewChars: 2000,
        readMaxTokens: 25_000,
      },
    }),
  },
  maskSecrets: (text: string) => text,
  logger: createLogger({ sinks: [], minLevel: 'error' }),
} as unknown as Parameters<typeof createTrainerTools>[0]);

function callTool(toolName: string, args: Record<string, unknown>) {
  const tool = tools.find(
    ({ name }) => name === toolName,
  ) as unknown as OutsideAgentTool<unknown>;

  return tool.execute({
    args: tool.argsSchema.parse(args),
    callId: 'call',
    caller: { agentId: 'training', ownerId: 'owner' } as ToolCaller,
  } as Parameters<typeof tool.execute>[0]);
}

const readDocument = (conversation: string, document: number) =>
  callTool('read_past_document', { conversation, document });

// Catches: a trainer that cannot open the documents of its own replays, one that reads a run of another training or
// user, and a refusal that tells such a run exists.
describe('read_past_document opens the documents of past tasks and of the replays of its own training', () => {
  it.each([
    ['a replay of the base', BASE_REPLAY],
    ['a replay of an attempt', ATTEMPT_REPLAY],
    ['a past task', PAST_TASK],
  ])('reads a document of %s', async (_, conversation) => {
    expect(await readDocument(conversation, DOCUMENT)).toEqual({
      kind: 'done',
      outcome: 'success',
      text: `Document 7: Report\n[lines 1-1 of 1: end of the text.]\nof ${conversation}`,
    });
  });

  it.each([
    ['a replay of another training', FOREIGN_REPLAY, DOCUMENT],
    ['a conversation that is not a past task', FOREIGN_CHAT, DOCUMENT],
    ['a number the replay does not have', BASE_REPLAY, 8],
  ])('refuses %s with one text', async (_, conversation, document) => {
    expect(await readDocument(conversation, document)).toEqual({
      kind: 'refused',
      reason: 'invalid_arguments',
      text: 'There is no such document of a past task or of a replay of this training.',
    });
  });
});

// Catches: a test whose run ended with its text and no report document reaching the trainer without its result.
it('test_results gives the report document of a run, or else its last answer', async () => {
  expect(await callTool('test_results', {})).toMatchObject({
    kind: 'done',
    stored: {
      value: [
        { report: `of ${TEST_WITH_DOCUMENT}` },
        { report: 'There are 42 errors' },
      ],
    },
  });
});
