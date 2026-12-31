import type { TrackerAccess, TrackerWhen } from '@overture-os/contracts';

import {
  atTrackerTime,
  taskRow,
  trackerOver,
} from '../../test/support/tracker-store';
import { errorCodeOf } from '../common/api-error';

import type { TrackerService } from './tracker.service';

const DAILY: TrackerWhen = {
  rule: { kind: 'daily', time: '09:00' },
  timeZone: 'UTC',
  endDate: null,
};

const codeOf = (work: Promise<unknown>): Promise<string> =>
  work.then(() => 'done', errorCodeOf);

atTrackerTime();

// Red if a user reads or changes by its id a task or an activity that is not theirs, or one as the other.
describe('an id that names nothing of the user', () => {
  type Operation = (service: TrackerService, id: string) => Promise<unknown>;

  const onTask: [string, Operation][] = [
    ['reads a task', (service, id) => service.get(id, 'boris')],
    ['reads its runs', (service, id) => service.runs(id, 'boris')],
    [
      'changes a task',
      (service, id) =>
        service.update(id, 'boris', { instruction: 'Other' }, 'form'),
    ],
    [
      'pauses a task',
      (service, id) => service.update(id, 'boris', { paused: true }, 'form'),
    ],
    ['deletes a task', (service, id) => service.delete(id, 'boris')],
  ];

  const changesTime: Operation = (service, id) =>
    service.updateActivityTime(id, 'boris', { when: DAILY, paused: true });

  it.each([
    ...onTask.map(([name, operation]) => ({
      name,
      operation,
      wrongKind: 'assistant' as const,
      code: 'TRACKER_TASK_NOT_FOUND',
    })),
    {
      name: 'changes the time of an activity',
      operation: changesTime,
      wrongKind: 'user' as const,
      code: 'ACTIVITY_NOT_FOUND',
    },
  ])(
    '$name: $code and nothing changes',
    async ({ operation, wrongKind, code }) => {
      const rows = [
        taskRow({ ownerId: 'anna', ledBy: 'user' }),
        taskRow({
          ownerId: 'anna',
          ledBy: 'assistant',
          status: 'in_progress',
        }),
        taskRow({
          ownerId: 'boris',
          ledBy: wrongKind,
          status: wrongKind === 'assistant' ? 'in_progress' : null,
        }),
      ];

      const before = structuredClone(rows);
      const { service } = trackerOver(rows);

      for (const id of [...before.map((row) => row.id), 'not-a-uuid']) {
        expect(await codeOf(operation(service, id))).toBe(code);
      }

      expect(rows).toEqual(before);
    },
  );
});

// Red if a task gets full access without the user's consent, or a user who gave it is asked again at every edit.
describe('full access of a task', () => {
  const create = (service: TrackerService, consent?: boolean) =>
    service.create(
      'anna',
      {
        title: 'Incidents',
        instruction: 'Close the old incidents',
        agentId: null,
        when: DAILY,
        newChatPerRun: false,
        access: 'full',
        consent,
      },
      null,
    );

  it.each<{
    name: string;
    saved?: TrackerAccess;
    act: (service: TrackerService, id: string) => Promise<unknown>;
    ends: string;
    access: TrackerAccess[];
  }>([
    {
      name: 'a new task without consent is not created',
      act: (service) => create(service),
      ends: 'TRACKER_CONSENT_REQUIRED',
      access: [],
    },
    {
      name: 'a new task with a refused consent is not created',
      act: (service) => create(service, false),
      ends: 'TRACKER_CONSENT_REQUIRED',
      access: [],
    },
    {
      name: 'a new task with consent has it',
      act: (service) => create(service, true),
      ends: 'done',
      access: ['full'],
    },
    {
      name: 'an edit without consent does not give it',
      saved: 'read',
      act: (service, id) =>
        service.update(id, 'anna', { access: 'full' }, 'form'),
      ends: 'TRACKER_CONSENT_REQUIRED',
      access: ['read'],
    },
    {
      name: 'an edit with consent gives it',
      saved: 'read',
      act: (service, id) =>
        service.update(id, 'anna', { access: 'full', consent: true }, 'form'),
      ends: 'done',
      access: ['full'],
    },
    {
      name: 'a later edit of a task that has it needs no new consent',
      saved: 'full',
      act: (service, id) =>
        service.update(
          id,
          'anna',
          { access: 'full', instruction: 'Close all incidents' },
          'form',
        ),
      ends: 'done',
      access: ['full'],
    },
  ])('$name', async ({ saved, act, ends, access }) => {
    const rows = saved === undefined ? [] : [taskRow({ access: saved })];
    const { service } = trackerOver(rows);

    expect(await codeOf(act(service, rows[0]?.id ?? ''))).toBe(ends);
    expect(rows.map((row) => row.access)).toEqual(access);
  });
});
