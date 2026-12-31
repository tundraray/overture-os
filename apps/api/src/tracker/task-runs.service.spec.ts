import type {
  IdentityUsersRepository,
  NewTrackerTaskRunRow,
  RuntimeTasksRepository,
  TrackerTaskChange,
  TrackerTaskRow,
  TrackerTaskRunsRepository,
  TrackerTasksRepository,
} from '@overture-os/db';

import {
  assignNamed,
  silentLogger,
  taskRow,
  transactionsOver,
} from '../../test/support/tracker-store';
import type { ConversationsService } from '../chat/threads/conversations.service';

import { TaskRunsService } from './task-runs.service';

/** Two passes at `now` that both read `task` as due before either claimed it; the messages, the runs and its next term. */
async function passTwice(task: TrackerTaskRow, now: string) {
  const rows = [task];
  const readAsDue = structuredClone(rows);
  const sent: string[] = [];
  const runs: NewTrackerTaskRunRow[] = [];

  const service = new TaskRunsService(
    transactionsOver(rows),
    {
      listDue: async () => structuredClone(readAsDue),
      hold: async () => structuredClone(rows[0]),
      findListed: async () => ({ conversationOpen: true }),
      change: async (_id: string, change: TrackerTaskChange) => {
        assignNamed(task, change);
      },
    } as unknown as TrackerTasksRepository,
    {
      last: async () => undefined,
      insert: async (run: NewTrackerTaskRunRow) => {
        runs.push(run);
        return { ...run, id: `run-${runs.length}` };
      },
    } as unknown as TrackerTaskRunsRepository,
    {
      findById: async () => ({ status: 'active', language: 'en' }),
    } as unknown as IdentityUsersRepository,
    { notify: async () => undefined } as unknown as RuntimeTasksRepository,
    {
      sendWithoutKey: async (
        _threadId: string,
        _ownerId: string,
        { text }: { text: string },
      ) => {
        sent.push(text);
      },
    } as unknown as ConversationsService,
    silentLogger,
  );

  vi.setSystemTime(now);
  await service.pass();
  await service.pass();
  return {
    sent,
    runs: runs.length,
    nextRunAt: task.nextRunAt?.toISOString() ?? null,
  };
}

afterEach(() => {
  vi.useRealTimers();
});

// Red if a term two passes have read is sent by both, or every term missed while the server was down gets a run.
it.each<{
  name: string;
  task: Partial<TrackerTaskRow>;
  now: string;
  nextRunAt: string | null;
}>([
  {
    name: 'a term that has just come',
    task: {},
    now: '2026-12-11T09:00:03.000Z',
    nextRunAt: '2026-12-12T09:00:00.000Z',
  },
  {
    name: 'three missed terms of a repeated task',
    task: {
      rule: { kind: 'every_hours', hours: 1 },
      ruleSetAt: new Date('2026-12-10T08:30:00.000Z'),
      nextRunAt: new Date('2026-12-10T09:30:00.000Z'),
    },
    now: '2026-12-10T12:00:00.000Z',
    nextRunAt: '2026-12-10T12:30:00.000Z',
  },
  {
    name: 'the missed term of a single run',
    task: {
      rule: { kind: 'once', date: '2026-12-10', time: '09:00' },
      nextRunAt: new Date('2026-12-10T09:00:00.000Z'),
    },
    now: '2026-12-12T00:00:00.000Z',
    nextRunAt: null,
  },
])('$name is sent once and gives one run', async ({ task, now, nextRunAt }) => {
  expect(await passTwice(taskRow(task), now)).toEqual({
    sent: ['Send me the new incidents'],
    runs: 1,
    nextRunAt,
  });
});
