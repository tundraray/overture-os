import { randomUUID } from 'node:crypto';

import type { ConversationOperations } from '@overture-os/agents';
import { createLogger } from '@overture-os/common';
import type {
  ConversationsRepository,
  Db,
  IdentityUsersRepository,
  RuntimeTasksRepository,
  TrackerTaskChange,
  TrackerTaskListRow,
  TrackerTaskRow,
  TrackerTaskRunsRepository,
  TrackerTasksRepository,
} from '@overture-os/db';
import type { Clock } from '@overture-os/runtime';

import type { AuditLog } from '../../src/audit/audit-log';
import type { ConversationsService } from '../../src/chat/threads/conversations.service';
import type { TitleService } from '../../src/chat/threads/title.service';
import { TaskReader } from '../../src/tracker/state/task-reader';
import { TrackerService } from '../../src/tracker/tracker.service';

export const silentLogger = createLogger({ sinks: [], minLevel: 'error' });

/** A row of `tracker_tasks`: by default a task that runs every day at 09:00 UTC and only reads. */
export function taskRow(fields: Partial<TrackerTaskRow>): TrackerTaskRow {
  const saved = new Date('2026-12-01T00:00:00.000Z');
  return {
    id: randomUUID(),
    ownerId: 'anna',
    ledBy: 'user',
    title: 'Incidents',
    status: null,
    instruction: 'Send me the new incidents',
    agentId: null,
    rule: { kind: 'daily', time: '09:00' },
    timeZone: 'UTC',
    ruleSetAt: saved,
    endsOn: null,
    nextRunAt: new Date('2026-12-11T09:00:00.000Z'),
    paused: false,
    conversationId: null,
    newChatPerRun: false,
    access: 'read',
    createdAt: saved,
    updatedAt: saved,
    ...fields,
  };
}

/** Writes the named fields, as the database does: one left `undefined` keeps its value. */
export function assignNamed(row: TrackerTaskRow, change: object): void {
  Object.assign(
    row,
    Object.fromEntries(
      Object.entries(change).filter(([, value]) => value !== undefined),
    ),
  );
}

/** The transactions over `rows`: a failed one puts them back. */
export function transactionsOver(rows: TrackerTaskRow[]): Db {
  const run = async <T>(work: () => Promise<T>): Promise<T> => {
    const before = structuredClone(rows);

    try {
      return await work();
    } catch (error) {
      rows.splice(0, rows.length, ...before);
      throw error;
    }
  };

  return { transaction: run, savepoint: run } as unknown as Db;
}

/** The clock of the tracker's unit tests; its zone and that of the users is UTC. */
export const clockAt = (iso: string): Clock => ({
  now: () => new Date(iso),
  setTimer: () => () => undefined,
});

/** `TrackerService` over tasks and activities kept in `rows`, each found only as its repository finds it, by the owner. */
export function trackerOver(rows: TrackerTaskRow[]) {
  const work = (id: string, ownerId: string) =>
    rows.find((row) => row.id === id && row.ownerId === ownerId);

  const task = (id: string, ownerId: string) => {
    const row = work(id, ownerId);
    return row?.ledBy === 'user' ? row : undefined;
  };

  const db = transactionsOver(rows);
  const clock = clockAt('2026-12-10T12:00:00.000Z');

  const tasks = {
    insert: async (fields: Partial<TrackerTaskRow>) => {
      const row = taskRow({ ...fields });
      rows.push(row);
      return row;
    },
    findOwned: async (id: string, ownerId: string) => task(id, ownerId),
    findWork: async (id: string, ownerId: string) => {
      const row = work(id, ownerId);
      return row && { ...row };
    },
    findListed: async (
      id: string,
      ownerId: string,
    ): Promise<TrackerTaskListRow | undefined> => {
      const row = task(id, ownerId);
      return (
        row && {
          task: { ...row },
          agentName: null,
          agentKind: null,
          conversationTitle: null,
          conversationOpen: false,
          conversationOwn: false,
        }
      );
    },
    hold: async (id: string) => rows.find((row) => row.id === id),
    update: async (id: string, ownerId: string, change: TrackerTaskChange) => {
      const row = task(id, ownerId);
      if (row !== undefined) assignNamed(row, change);

      return row;
    },
    change: async (id: string, change: TrackerTaskChange) => {
      const row = rows.find((item) => item.id === id);
      if (row !== undefined) assignNamed(row, change);
    },
    delete: async (id: string, ownerId: string) => {
      const row = task(id, ownerId);
      if (row !== undefined) rows.splice(rows.indexOf(row), 1);

      return row !== undefined;
    },
    conversationIds: async () => [],
  } as unknown as TrackerTasksRepository;

  const runs = {
    lastOf: async () => [],
    page: async () => [],
  } as unknown as TrackerTaskRunsRepository;

  const users = {
    turnProfile: async () => ({ name: null, timeZone: 'UTC' }),
    assistantOwner: async () => undefined,
  } as unknown as IdentityUsersRepository;

  const service = new TrackerService(
    db,
    tasks,
    runs,
    new TaskReader(runs, {
      stateFacts: async () => [],
      runFailures: async () => new Map(),
    } as unknown as ConversationsRepository),
    users,
    { notify: async () => undefined } as unknown as RuntimeTasksRepository,
    {
      checkedParts: async () => ({ files: [], tools: [] }),
    } as unknown as ConversationsService,
    {
      modelTitle: async () => '',
    } as unknown as TitleService,
    {} as ConversationOperations,
    { record: async () => undefined } as unknown as AuditLog,
    clock,
    silentLogger,
  );

  return { service, tasks, users, db, clock };
}
