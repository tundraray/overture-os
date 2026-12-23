import { createLogger } from '@overture-os/common';
import { describe, expect, it } from 'vitest';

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
  },
  access: { tools: async () => ({ kind: 'allowed', allows: () => true }) },
  registry: { declaredMcpTools: async () => [] },
  // Every run has the document, those of other trainings and users too: only the trainer's check keeps them closed.
  documentRows: {
    findInNotepad: async ({ runId }: { runId: string }, id: number) =>
      id === DOCUMENT
        ? { id, title: 'Report', text: `of ${runId}` }
        : undefined,
  },
  settingsRows: {
    read: async () => ({
      value: {
        storeFromChars: 50_000,
        previewChars: 2_000,
        readMaxTokens: 25_000,
      },
    }),
  },
  maskSecrets: (text: string) => text,
  logger: createLogger({ sinks: [], minLevel: 'error' }),
} as unknown as Parameters<typeof createTrainerTools>[0]);

function readDocument(conversation: string, document: number) {
  const tool = tools.find(
    ({ name }) => name === 'read_past_document',
  ) as unknown as OutsideAgentTool<unknown>;
  return tool.execute({
    args: tool.argsSchema.parse({ conversation, document }),
    callId: 'call',
    caller: { agentId: 'training', ownerId: 'owner' } as ToolCaller,
  } as Parameters<typeof tool.execute>[0]);
}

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
