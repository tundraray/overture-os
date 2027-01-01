import { describe, expect, it } from 'vitest';

import { silentLogger } from '@overture-os/common/testing';
import { fixtureId } from '@overture-os/contracts/testing';

import type { OutsideAgentTool, ToolCaller } from '../../../tools/tool';

import { createTrainerTools } from './trainer-tools';

const RUN = fixtureId(1);
const EARLIER_RUN = fixtureId(2);
const PAST_TASK = fixtureId(3);
const FOREIGN_RUN = fixtureId(4);
const FOREIGN_CHAT = fixtureId(5);

const DOCUMENT = 7;

/** The checks of each training; the third is another user's. */
const CHECKS = new Map([
  ['training', RUN],
  ['earlier-training', EARLIER_RUN],
  ['foreign-training', FOREIGN_RUN],
]);

const tools = createTrainerTools({
  trainingRows: {
    find: async (id: string) => ({ id, agentId: 'agent' }),
    ofAgent: async (_agentId: string, ownerId: string) =>
      ownerId === 'owner'
        ? [{ id: 'training' }, { id: 'earlier-training' }]
        : [{ id: 'foreign-training' }],
  },
  checkRows: {
    ofTrainings: async (ids: readonly string[]) =>
      ids.map((id) => ({
        check: { tasks: [{ answers: [{ runId: CHECKS.get(id) }] }] },
      })),
  },
  agentRows: {
    findAny: async () => ({
      version: 1,
      deletedAt: null,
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
  history: { all: async () => [] },
  access: { tools: async () => ({ kind: 'allowed', allows: () => true }) },
  registry: { declaredMcpTools: async () => [] },
  // Every run has the document, those of other users too: only the trainer's check keeps them closed.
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
        previewChars: 2000,
        readMaxTokens: 25_000,
      },
    }),
  },
  maskSecrets: (text: string) => text,
  logger: silentLogger,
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

// Catches: a trainer that cannot open the documents of the runs of its checks, one that reads a run of another user,
// and a refusal that tells such a run exists.
describe('read_past_document opens the documents of past tasks and of the runs of checks', () => {
  it.each([
    ['a run of its check', RUN],
    ["a run of the starter's earlier training", EARLIER_RUN],
    ['a past task', PAST_TASK],
  ])('reads a document of %s', async (_, conversation) => {
    expect(await readDocument(conversation, DOCUMENT)).toEqual({
      kind: 'done',
      outcome: 'success',
      text: `Document 7: Report\n[lines 1-1 of 1: end of the text.]\nof ${conversation}`,
    });
  });

  it.each([
    ["a run of another user's training", FOREIGN_RUN, DOCUMENT],
    ['a conversation that is not a past task', FOREIGN_CHAT, DOCUMENT],
  ])('refuses %s with one text', async (_, conversation, document) => {
    expect(await readDocument(conversation, document)).toEqual({
      kind: 'refused',
      reason: 'invalid_arguments',
      text: 'There is no such document of a past task or of a run of a check.',
    });
  });
});
