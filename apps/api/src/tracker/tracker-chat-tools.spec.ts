import type { Logger } from '@overture-os/common';
import type {
  TaskToolArgs,
  TrackerTaskPatchBody,
  TrackerTaskView,
} from '@overture-os/contracts';
import { describe, expect, it, vi } from 'vitest';
import { apiError } from '../common/api-error';
import {
  createTrackerChatTools,
  type TrackerChatToolsOptions,
} from './tracker-chat-tools';

const OWNER = 'owner-1';
const OWN_TASK = '11111111-1111-4111-8111-111111111111';
const FOREIGN_TASK = '22222222-2222-4222-8222-222222222222';

function stubLogger(): Logger {
  const logger: Logger = {
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    child: () => logger,
  };
  return logger;
}

/**
 * The service as the tools see it: one task of the owner with labels `a`, `b` and one task of another employee. Any
 * other id, and the other employee's task, answer 404 `TRACKER_TASK_NOT_FOUND`, as `TrackerService` does.
 */
function stubTracker() {
  const view = {
    id: OWN_TASK,
    title: 'Alerts',
    status: 'todo',
    labels: ['a', 'b'],
  } as TrackerTaskView;
  const owned = (id: string, ownerId: string): TrackerTaskView => {
    if (id !== OWN_TASK || ownerId !== OWNER)
      throw apiError(404, 'TRACKER_TASK_NOT_FOUND', 'Task not found');
    return view;
  };
  const tracker: TrackerChatToolsOptions['tracker'] = {
    list: vi.fn(),
    get: async (id, ownerId) => owned(id, ownerId),
    create: async (ownerId, body) => {
      if (body.parentId !== undefined) owned(body.parentId, ownerId);
      return { ...view, title: body.title };
    },
    update: async (id, ownerId, patch: TrackerTaskPatchBody) => {
      owned(id, ownerId);
      if (patch.labels !== undefined) view.labels = patch.labels;
      return view;
    },
    comment: async (id, ownerId) => owned(id, ownerId),
  };
  return { tracker, view };
}

function manageTask(tracker: TrackerChatToolsOptions['tracker']) {
  const [, tool] = createTrackerChatTools({ tracker, logger: stubLogger() });
  return (args: TaskToolArgs) =>
    tool.execute({
      args,
      callId: 'call-1',
      caller: { ownerId: OWNER, agentId: 'agent-1', rootId: 'root-1' },
      effects: {},
    } as Parameters<typeof tool.execute>[0]);
}

// KD-2, AC-03.3: a change that names labels keeps the others; a label already there is not repeated. Catches the
// labels sent as the whole list, which would wipe the saved ones.
describe('manage_task change merges the named labels into the saved ones', () => {
  it.each<{
    name: string;
    addLabels?: string[];
    removeLabels?: string[];
    expected: string[];
  }>([
    { name: 'add one', addLabels: ['urgent'], expected: ['a', 'b', 'urgent'] },
    { name: 'add one already there', addLabels: ['a'], expected: ['a', 'b'] },
    {
      name: 'remove one, add one',
      addLabels: ['c'],
      removeLabels: ['a'],
      expected: ['b', 'c'],
    },
  ])('$name', async ({ addLabels, removeLabels, expected }) => {
    const { tracker, view } = stubTracker();
    const result = await manageTask(tracker)({
      action: 'change',
      taskId: OWN_TASK,
      ...(addLabels === undefined ? {} : { addLabels }),
      ...(removeLabels === undefined ? {} : { removeLabels }),
    });
    expect(result).toMatchObject({ kind: 'done', outcome: 'success' });
    expect(view.labels).toEqual(expected);
  });
});

// KD-3, AC-05.1: a 404 of the service becomes one `taskId` refusal, so the chat learns nothing of other employees'
// tasks. Catches a service error thrown instead of the refusal.
describe('manage_task refuses an id that is not among the employee tasks with one text', () => {
  const taskText =
    "taskId: there is no task with this id among the employee's tasks";
  it.each<{ name: string; args: TaskToolArgs; text: string }>([
    {
      name: 'change of a foreign task',
      args: { action: 'change', taskId: FOREIGN_TASK, status: 'done' },
      text: taskText,
    },
    {
      name: 'comment on a malformed id',
      args: { action: 'comment', taskId: 'not-a-uuid', comment: 'Done?' },
      text: taskText,
    },
    {
      name: 'create under a foreign parent',
      args: { action: 'create', title: 'Sub', parentId: FOREIGN_TASK },
      text: "parentId: there is no task with this id among the employee's tasks",
    },
  ])('$name', async ({ args, text }) => {
    const { tracker } = stubTracker();
    expect(await manageTask(tracker)(args)).toEqual({
      kind: 'refused',
      reason: 'invalid_arguments',
      text,
    });
  });
});
