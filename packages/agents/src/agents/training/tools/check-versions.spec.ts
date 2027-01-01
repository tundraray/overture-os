import { silentLogger } from '@overture-os/common/testing';
import type { CheckTask } from '@overture-os/contracts';
import { fixtureId } from '@overture-os/contracts/testing';

import type { StartResolution } from '../../../start';

import { createCheckVersionsTool } from './check-versions';

type Tool = ReturnType<typeof createCheckVersionsTool>;
type Call = Parameters<Tool['execute']>[0];

const CHECK = fixtureId(1);
const CHECKED_BEFORE = fixtureId(2);
const NEW_TASK = fixtureId(3);
const FOREIGN_TASK = fixtureId(4);

const TEST = { task: 'Count the errors', criteria: ['It counts all errors'] };

interface Inserted {
  readonly versions: readonly string[];
  readonly comparedVersionId: string | null;
  readonly tasks: readonly CheckTask[];
}

/** Calls the tool as the trainer of an agent with versions 1 to 3, or of a new agent with its confirmed plan. */
async function check(
  args: Partial<Call['args']>,
  plan: { readonly tests: readonly (typeof TEST)[] } | null = null,
) {
  const inserted: Inserted[] = [];

  const tool = createCheckVersionsTool({
    trainingRows: {
      find: async () => ({ id: 'training', agentId: 'agent', plan }),
      ofAgent: async () => [{ id: 'training' }],
    },
    checkRows: {
      insert: async (row: Inserted) => inserted.push(row),
      ofTrainings: async () => [
        {
          check: {
            tasks: [
              {
                pastConversationId: CHECKED_BEFORE,
                criteria: ['The first criterion'],
              },
            ],
          },
        },
      ],
    },
    agentRows: {
      findAny: async () => ({
        deletedAt: null,
        content: {
          prompt: 'Count',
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
      visibleVersions: async () =>
        [1, 2, 3].map((number) => ({ number, id: `v${number}` })),
      findVersions: async (ids: readonly string[]) =>
        ids.map((id) => ({
          id,
          agentId: id === 'foreign' ? 'other' : 'agent',
        })),
    },
    conversationRows: {
      findMany: async (ids: readonly string[]) =>
        ids.map((id) => ({
          id,
          agentVersionId: id === FOREIGN_TASK ? 'foreign' : 'v1',
        })),
    },
    sessions: { ensureSession: async () => undefined },
    audit: async () => undefined,
    maxDepth: 4,
    logger: silentLogger,
  } as unknown as Parameters<typeof createCheckVersionsTool>[0]);

  const answer = await tool.execute({
    args: { versions: [3], compareWith: 2, ...args },
    callId: 'call',
    caller: {
      agentId: 'training',
      ownerId: 'owner',
      depth: 0,
      attendance: { kind: 'user' },
      trackerTaskIds: [],
    },
    effects: { spawn: async () => CHECK },
    prepared: {
      startedAt: 0,
      resolution: {
        kind: 'started',
        run: {
          version: { id: 'judge', kind: 'deep_agent', content: {} },
          name: 'Judge',
          subagent: null,
          model: 'haiku',
        },
      } as unknown as StartResolution,
    },
  } as unknown as Call);

  return { answer, inserted, schema: tool.argsSchema };
}

// Catches: money spent twice on one version or task; a version the starter does not see or another agent's task run; a
// check whose tasks nothing says how to assess.
describe('a check that is refused starts nothing', () => {
  it.each<[string, object]>([
    ['the same version twice', { versions: [3, 3], compareWith: null }],
    [
      'the same past task twice',
      {
        versions: [3],
        compareWith: null,
        tasks: [{ conversation: NEW_TASK }, { conversation: NEW_TASK }],
      },
    ],
  ])('%s', async (_, args) => {
    const { schema } = await check({});
    expect(schema.safeParse(args).success).toBe(false);
  });

  const criteria = ['It is right'];
  const tasks = [{ conversation: NEW_TASK, criteria }];
  const plan = { tests: [TEST] };

  it.each<[string, Parameters<typeof check>, RegExp]>([
    [
      'a version against itself',
      [{ compareWith: 3, tasks }],
      /version 3 is among the checked versions/,
    ],
    [
      'a version the starter does not see',
      [{ versions: [3, 4], tasks }],
      /no version 4/,
    ],
    [
      'a compared version the starter does not see',
      [{ compareWith: 9, tasks }],
      /no version 9/,
    ],
    ['no past task', [{ tasks: [] }], /at least one past task/],
    [
      'a past task of another agent',
      [{ tasks: [...tasks, { conversation: FOREIGN_TASK, criteria }] }],
      /task 2 is not a past task of the agent/,
    ],
    [
      'a new task without criteria',
      [{ tasks: [{ conversation: NEW_TASK }] }],
      /task 1 has no criteria/,
    ],
    [
      'past tasks for a new agent',
      [{ tasks }, plan],
      /tests of its confirmed plan/,
    ],
  ])('%s', async (_, call, text) => {
    const { answer, inserted } = await check(...call);

    expect(answer).toMatchObject({
      kind: 'refused',
      text: expect.stringMatching(text),
    });

    expect(inserted).toEqual([]);
  });
});

// Catches: two checks of one task by different criteria, which cannot be compared, and the change not told.
it('a task checked before keeps its criteria, and the trainer is told so', async () => {
  const { answer, inserted } = await check({
    tasks: [
      { conversation: NEW_TASK, criteria: ['Its own'] },
      { conversation: CHECKED_BEFORE, criteria: ['Another one'] },
    ],
  });

  expect(inserted).toMatchObject([
    {
      versions: ['v3'],
      comparedVersionId: 'v2',
      tasks: [
        { pastConversationId: NEW_TASK, criteria: ['Its own'] },
        {
          pastConversationId: CHECKED_BEFORE,
          criteria: ['The first criterion'],
        },
      ],
    },
  ]);

  expect(answer).toMatchObject({
    childAgentId: CHECK,
    text: expect.stringContaining(
      'Tasks 2 keep the criteria of their earlier check.',
    ),
  });
});
