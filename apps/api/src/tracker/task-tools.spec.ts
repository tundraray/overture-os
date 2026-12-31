import type {
  InCommitAgentTool,
  ToolCaller,
  ToolRegistry,
} from '@overture-os/agents';
import type { TaskToolArgs, TrackerAccess } from '@overture-os/contracts';
import type { TrackerTaskRow } from '@overture-os/db';

import {
  atTrackerTime,
  silentLogger,
  taskRow,
  trackerOver,
} from '../../test/support/tracker-store';

import { TaskTools } from './task-tools';

const CALLER = {
  agentId: 'chat-1',
  rootId: 'chat-1',
  ownerId: 'anna',
  attendance: { kind: 'user' },
} as unknown as ToolCaller;

function manageTaskOver(rows: TrackerTaskRow[]) {
  const registered: InCommitAgentTool<TaskToolArgs>[] = [];
  const { service, tasks, users, db } = trackerOver(rows);

  new TaskTools(
    {
      register: (tool: InCommitAgentTool<TaskToolArgs>) =>
        registered.push(tool),
    } as unknown as ToolRegistry,
    db,
    service,
    tasks,
    users,
    silentLogger,
  ).onModuleInit();

  const tool = registered.find(({ name }) => name === 'manage_task');
  if (tool === undefined) throw new Error('manage_task is not registered');

  return tool;
}

const execute = (tool: InCommitAgentTool<TaskToolArgs>, args: unknown) =>
  tool.execute({
    args: tool.argsSchema.parse(args),
    callId: 'call-1',
    caller: CALLER,
    prepared: undefined,
  } as never);

atTrackerTime();

// Red if a text the model has read gives a task full access, or rewrites what a task with full access does and leaves
// it that access.
it.each<{
  name: string;
  saved?: TrackerAccess;
  args: object;
  access: TrackerAccess;
  saysDropped: boolean;
}>([
  {
    name: 'a task created with full access named only reads',
    args: {
      action: 'create',
      title: 'Incidents',
      instruction: 'Close the old incidents',
      rule: { kind: 'daily', time: '09:00' },
      access: 'full',
      consent: true,
    },
    access: 'read',
    saysDropped: false,
  },
  {
    name: 'a change that names full access does not give it',
    saved: 'read',
    args: {
      action: 'change',
      instruction: 'Close the old incidents',
      access: 'full',
      consent: true,
    },
    access: 'read',
    saysDropped: false,
  },
  {
    name: 'a new instruction takes full access away',
    saved: 'full',
    args: { action: 'change', instruction: 'Close all incidents' },
    access: 'read',
    saysDropped: true,
  },
  {
    name: 'a new time takes full access away',
    saved: 'full',
    args: { action: 'change', rule: { kind: 'every_hours', hours: 1 } },
    access: 'read',
    saysDropped: true,
  },
  {
    name: 'a pause keeps full access',
    saved: 'full',
    args: { action: 'pause' },
    access: 'full',
    saysDropped: false,
  },
  {
    name: 'a resume keeps full access',
    saved: 'full',
    args: { action: 'resume' },
    access: 'full',
    saysDropped: false,
  },
])('manage_task: $name', async ({ saved, args, access, saysDropped }) => {
  const rows = saved === undefined ? [] : [taskRow({ access: saved })];

  const result = await execute(manageTaskOver(rows), {
    ...args,
    ...(saved === undefined ? {} : { taskId: rows[0]?.id }),
  });

  if (result.kind !== 'done') throw new Error(`refused: ${result.text}`);

  expect(rows.map((row) => row.access)).toEqual([access]);
  expect(result.text.includes('Access: full -> read')).toBe(saysDropped);
});

// Red if the model of one user changes a task of another by its id, or shows its title on the card of a deletion.
it.each([
  { action: 'change', instruction: 'Other' },
  { action: 'pause' },
  { action: 'resume' },
  { action: 'delete' },
])("manage_task refuses to $action another user's task", async (args) => {
  const rows = [taskRow({ ownerId: 'boris' })];
  const before = structuredClone(rows);
  const tool = manageTaskOver(rows);
  const call = tool.argsSchema.parse({ ...args, taskId: rows[0]?.id });

  expect(await execute(tool, call)).toMatchObject({ kind: 'refused' });

  expect(await tool.confirmation?.review?.(call, CALLER)).toMatchObject({
    kind: 'refused',
  });

  expect(rows).toEqual(before);
});

// Red if the run of a task at its time may change tasks: the tools step refuses there only the tools with this mark.
it('manage_task is called only in the turn of the user', () => {
  expect(manageTaskOver([]).attendedOnly).toBe(true);
});
