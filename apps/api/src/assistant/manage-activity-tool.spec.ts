import type {
  InCommitAgentTool,
  ToolCaller,
  ToolRegistry,
} from '@overture-os/agents';
import {
  activityPath,
  type ActivityToolArgs,
  type TrackerAccess,
} from '@overture-os/contracts';
import type {
  ActivityRow,
  AssistantActivitiesRepository,
  RuntimeTasksRepository,
  TrackerTaskRow,
} from '@overture-os/db';

import {
  assignNamed,
  atTrackerTime,
  silentLogger,
  taskRow,
  trackerOver,
} from '../../test/support/tracker-store';
import type { TaskReader } from '../tracker/state/task-reader';

import { ActivitiesService } from './activities.service';
import type { ActivityFeedService } from './activity-feed.service';
import type { ActivityLinksService } from './activity-links.service';
import { ManageActivityTool } from './manage-activity-tool';

const ASSISTANT = '7f3c1a52-4b8e-4c1d-9a0e-2d6b5f8e1c40';
const DAILY = { kind: 'daily', time: '10:00' };

const activityRow = (fields: Partial<TrackerTaskRow>): TrackerTaskRow =>
  taskRow({ ledBy: 'assistant', status: 'in_progress', ...fields });

/** The activities among `rows`, found by their owner; the entries are not kept. */
function activitiesOver(rows: TrackerTaskRow[]): AssistantActivitiesRepository {
  const find = (id: string, ownerId: string) =>
    rows.find(
      (row) =>
        row.id === id && row.ownerId === ownerId && row.ledBy === 'assistant',
    );

  const shown = (row: TrackerTaskRow) => ({ ...row, goal: row.instruction });
  return {
    insert: async ({
      goal,
      ...fields
    }: Pick<ActivityRow, 'title' | 'goal' | 'status'> & {
      ownerId: string;
    }) => {
      const row = activityRow({
        ...fields,
        instruction: goal,
        rule: null,
        timeZone: null,
        ruleSetAt: null,
        nextRunAt: null,
      });

      rows.push(row);
      return shown(row);
    },
    findOwned: async (id: string, ownerId: string) => {
      const row = find(id, ownerId);
      return row && shown(row);
    },
    update: async (
      id: string,
      ownerId: string,
      { goal, ...change }: Partial<ActivityRow>,
    ) => {
      const row = find(id, ownerId);
      if (row === undefined) return undefined;

      assignNamed(row, { ...change, instruction: goal });
      return shown(row);
    },
    delete: async (id: string, ownerId: string) => {
      const row = find(id, ownerId);
      if (row !== undefined) rows.splice(rows.indexOf(row), 1);

      return row !== undefined;
    },
  } as unknown as AssistantActivitiesRepository;
}

/** Runs `manage_activity` for `anna` over `rows`; `activity` — the id of the activity the call names. */
async function manage(
  rows: TrackerTaskRow[],
  { activity, ...args }: { activity?: string; [field: string]: unknown },
) {
  const registered: InCommitAgentTool<ActivityToolArgs>[] = [];
  const { service, tasks, db } = trackerOver(rows);
  const activities = activitiesOver(rows);
  const links = {} as ActivityLinksService;

  new ManageActivityTool(
    {
      register: (tool: InCommitAgentTool<ActivityToolArgs>) =>
        registered.push(tool),
    } as unknown as ToolRegistry,
    new ActivitiesService(
      activities,
      {} as ActivityFeedService,
      {} as RuntimeTasksRepository,
      tasks,
      {} as TaskReader,
    ),
    activities,
    links,
    db,
    tasks,
    service,
    silentLogger,
  ).onModuleInit();

  const [tool] = registered;
  if (tool === undefined) throw new Error('manage_activity is not registered');

  return tool.execute({
    args: tool.argsSchema.parse({
      ...args,
      ...(activity === undefined
        ? {}
        : { activity: activityPath(ASSISTANT, activity) }),
    }),
    callId: 'call-1',
    caller: {
      agentId: ASSISTANT,
      rootId: ASSISTANT,
      ownerId: 'anna',
    } as unknown as ToolCaller,
    prepared: [],
  } as never);
}

atTrackerTime();

// Red if the platform goes on sending the goal of an activity that is over.
describe('the time of an activity', () => {
  const start = {
    action: 'start',
    title: 'Orders',
    goal: 'Check',
    entry: 'Go',
  };

  it.each<{
    name: string;
    saved?: Partial<TrackerTaskRow>;
    args: object;
    nextRunAt: string | null;
  }>([
    {
      name: 'runs while it is in progress',
      args: { ...start, rule: DAILY },
      nextRunAt: '2026-12-11T10:00:00.000Z',
    },
    {
      name: 'stays while it waits for a decision',
      saved: {},
      args: { action: 'update', entry: 'Which one?', status: 'needs_decision' },
      nextRunAt: '2026-12-11T09:00:00.000Z',
    },
    {
      name: 'goes when it becomes done',
      saved: {},
      args: { action: 'update', entry: 'Over', status: 'done' },
      nextRunAt: null,
    },
    {
      name: 'is not set for a closed one',
      saved: {
        status: 'done',
        rule: null,
        timeZone: null,
        ruleSetAt: null,
        nextRunAt: null,
      },
      args: { action: 'update', entry: 'More', rule: DAILY },
      nextRunAt: null,
    },
  ])('$name', async ({ saved, args, nextRunAt }) => {
    const rows = saved === undefined ? [] : [activityRow(saved)];

    const result = await manage(rows, { ...args, activity: rows[0]?.id });
    expect(result).toMatchObject({ kind: 'done', activityId: rows[0]?.id });

    expect(rows.map((row) => row.nextRunAt?.toISOString() ?? null)).toEqual([
      nextRunAt,
    ]);
  });
});

// Red if a goal or a time written in words keeps the full access given to another one.
it.each<{ name: string; args: object; access: TrackerAccess }>([
  {
    name: 'a new goal takes full access away',
    args: { goal: 'Close all incidents' },
    access: 'read',
  },
  {
    name: 'a new time takes full access away',
    args: { rule: DAILY },
    access: 'read',
  },
  {
    name: 'an entry and a pause keep full access',
    args: { paused: true },
    access: 'full',
  },
])('manage_activity: $name', async ({ args, access }) => {
  const rows = [activityRow({ access: 'full' })];

  await manage(rows, {
    action: 'update',
    entry: 'Changed',
    activity: rows[0]?.id,
    ...args,
  });

  expect(rows.map((row) => row.access)).toEqual([access]);
});

// Red if the assistant of one user changes an activity of another, or a task of its own user, by its id.
it.each([
  {
    action: 'update',
    entry: 'Changed',
    goal: 'Other',
    rule: DAILY,
    status: 'done',
  },
  { action: 'delete' },
])(
  "manage_activity refuses to $action another user's activity and a task",
  async (args) => {
    const rows = [
      activityRow({ ownerId: 'boris' }),
      taskRow({ ownerId: 'anna' }),
    ];

    const before = structuredClone(rows);

    for (const { id } of before) {
      const result = await manage(rows, { ...args, activity: id });
      expect(result).toMatchObject({ kind: 'refused' });
      expect(result).not.toHaveProperty('activityId');
    }

    expect(rows).toEqual(before);
  },
);

// Red if an answer is named after an activity the assistant has just deleted.
it('manage_activity leaves no mark of an activity it deletes', async () => {
  const rows = [activityRow({})];

  const result = await manage(rows, {
    action: 'delete',
    activity: rows[0]?.id,
  });

  expect(result).toMatchObject({ kind: 'done' });
  expect(result).not.toHaveProperty('activityId');
  expect(rows).toEqual([]);
});
