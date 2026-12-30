import { createLogger } from '@overture-os/common';
import type { Task } from '@overture-os/runtime';

import { admitTrainerRevival } from './trainer-revival';

const TRAINER = 'trainer-1';
const CHAT = 'chat-1';
const FINISHED_AT = new Date('2026-12-24T10:00:00.000Z');
const BEFORE = new Date('2026-12-24T09:59:00.000Z');
const AFTER = new Date('2026-12-24T10:01:00.000Z');

/** The chat spent 100 itself, the trainer 3 and its test run 2. */
const SPENT: Readonly<Record<string, number>> = {
  [CHAT]: 100,
  [TRAINER]: 3,
  'test-1': 2,
};
const TREE = [
  { taskId: CHAT, parentId: null },
  { taskId: TRAINER, parentId: CHAT },
  { taskId: 'test-1', parentId: TRAINER },
] as Task[];

interface Case {
  readonly messageAt: Date;
  readonly scheduleId?: string;
  readonly capUsd: number;
  readonly status?: Task['status'];
  readonly mayTrain?: boolean;
  readonly running?: { readonly threadId: string; readonly title: string };
}

/** A write of a new window: the training, its cap and the cleared cap mark. */
type SpendWindow = [
  string,
  { readonly capUsd: number; readonly cappedAt: null },
];

async function revive(facts: Case) {
  const windows: SpendWindow[] = [];
  const refusal = await admitTrainerRevival(
    {
      history: {
        lastMessage: async () => ({
          seq: 7,
          kind: 'user_message',
          createdAt: facts.messageAt,
          content: {
            text: 'One more fix',
            tools: [],
            schedule:
              facts.scheduleId === undefined
                ? null
                : {
                    scheduleId: facts.scheduleId,
                    name: 'Daily',
                    manual: false,
                  },
            sentAt: null,
            files: [],
            mentions: [],
            context: null,
            installationId: null,
          },
        }),
      },
      trainingRows: {
        find: async () => ({ capUsd: facts.capUsd }),
        runningTestRun: async () => facts.running,
        update: async (
          id: string,
          patch: { readonly capUsd: number; readonly cappedAt: null },
        ) => {
          windows.push([id, patch]);
        },
      },
      modelCalls: {
        sumTasks: async (ids: readonly string[]) =>
          String(ids.reduce((sum, id) => sum + SPENT[id]!, 0)),
      },
      logger: createLogger({ sinks: [], minLevel: 'error' }),
    } as unknown as Parameters<typeof admitTrainerRevival>[0],
    {
      trainer: { taskId: TRAINER, status: facts.status ?? 'completed' },
      finishedAt: FINISHED_AT,
      chatId: CHAT,
      ownerId: 'user-1',
      tree: TREE,
      terms: { mayTrain: facts.mayTrain ?? true, trainingCapUsd: 10 },
    },
  );
  return { refusal, windows };
}

// Catches: a chat that opens a budget without the user, a new window counted from the wrong spend, and a revival past
// the training right, beside another working run or of a stopped run nobody asked to continue.
describe('the revival of a finished trainer by its chat', () => {
  it.each<[string, Case, RegExp | null, SpendWindow[]]>([
    [
      'a new message of the user continues a stopped run in a window over its spend',
      { messageAt: AFTER, capUsd: 5, status: 'stopped' },
      null,
      [[TRAINER, { capUsd: 15, cappedAt: null }]],
    ],
    [
      'no new message, the cap is reached',
      { messageAt: BEFORE, capUsd: 5 },
      /after the next message of the user/,
      [],
    ],
    [
      'a new message of a schedule opens nothing',
      { messageAt: AFTER, scheduleId: 'schedule-1', capUsd: 5 },
      /after the next message of the user/,
      [],
    ],
    [
      'no new message, the cap is not reached',
      { messageAt: BEFORE, capUsd: 6 },
      null,
      [],
    ],
    [
      'no new message, the run was stopped below its cap',
      { messageAt: BEFORE, capUsd: 6, status: 'stopped' },
      /after the next message of the user/,
      [],
    ],
    [
      'another run works',
      {
        messageAt: AFTER,
        capUsd: 5,
        running: { threadId: 'chat-2', title: 'Invoices' },
      },
      /already creates and tests an agent in the conversation "Invoices"/,
      [],
    ],
    [
      'the training right is gone',
      { messageAt: AFTER, capUsd: 5, mayTrain: false },
      /no longer has the right/,
      [],
    ],
  ])('%s', async (_, facts, refusal, windows) => {
    const revival = await revive(facts);
    if (refusal === null) expect(revival.refusal).toBeNull();
    else expect(revival.refusal).toMatch(refusal);
    expect(revival.windows).toEqual(windows);
  });
});
