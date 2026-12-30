import { describe, expect, it, vi } from 'vitest';

import {
  AgentsError,
  type InCommitAgentTool,
  type ToolRegistry,
} from '@overture-os/agents';
import type { Logger } from '@overture-os/common';
import {
  TaskToolArgsSchema,
  type TaskToolArgs,
  type TrackerTaskPatchBody,
  type TrackerTaskView,
} from '@overture-os/contracts';
import type { Db } from '@overture-os/db';

import { apiError } from '../common/api-error';
import type { UsersService } from '../identity/users/users.service';

import { delegationRefusalOf, TrackerChatTools } from './tracker-chat-tools';
import type { TrackerService } from './tracker.service';

/** The part of the service the tools call. */
type Tracker = Pick<
  TrackerService,
  'list' | 'get' | 'create' | 'update' | 'comment' | 'delete' | 'delegate'
>;

const OWNER = 'owner-1';
const OWN_TASK = '11111111-1111-4111-8111-111111111111';
const FOREIGN_TASK = '22222222-2222-4222-8222-222222222222';
const ROOT = '33333333-3333-4333-8333-333333333333';
const TASK_CONVERSATION = '44444444-4444-4444-8444-444444444444';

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
 * The service as the tools see it: one task of the owner with labels `a`, `b` and one task of another user. Any
 * other id, and the other user's task, answer 404 `TRACKER_TASK_NOT_FOUND`, as `TrackerService` does.
 */
function stubTracker(forwardTo: string | null = null) {
  const view = {
    id: OWN_TASK,
    title: 'Alerts',
    status: 'todo',
    labels: ['a', 'b'],
    forwardTo:
      forwardTo === null
        ? null
        : { conversationId: forwardTo, title: 'Alerts' },
  } as TrackerTaskView;
  const owned = (id: string, ownerId: string): TrackerTaskView => {
    if (id !== OWN_TASK || ownerId !== OWNER)
      throw apiError(404, 'TRACKER_TASK_NOT_FOUND', 'Task not found');
    return view;
  };
  const tracker: Tracker = {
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
    // As the service: a forward without a live conversation is 409, nothing written.
    comment: async (id, ownerId, body) => {
      if (body.forward && view.forwardTo === null)
        throw apiError(
          409,
          'TRACKER_NO_CONVERSATION',
          'The task has no live conversation',
        );
      return owned(id, ownerId);
    },
    delete: vi.fn(),
    delegate: vi.fn(),
  };
  return { tracker, view };
}

function manageTask(tracker: Tracker) {
  const registered: InCommitAgentTool<TaskToolArgs>[] = [];
  const registry: Pick<ToolRegistry, 'register'> = {
    register: (tool) =>
      registered.push(tool as InCommitAgentTool<TaskToolArgs>),
  };
  new TrackerChatTools(
    registry as ToolRegistry,
    tracker as TrackerService,
    { findOr404: async () => ({ language: 'en' }) } as unknown as UsersService,
    { savepoint: (fn: () => unknown) => fn() } as unknown as Db,
    stubLogger(),
  ).onModuleInit();
  const tool = registered.find(({ name }) => name === 'manage_task');
  if (tool === undefined) throw new Error('manage_task is not registered');
  return (args: TaskToolArgs) =>
    tool.execute({
      args,
      callId: 'call-1',
      caller: {
        ownerId: OWNER,
        agentId: 'agent-1',
        rootId: ROOT,
        listed: [],
      },
      effects: {},
    } as unknown as Parameters<typeof tool.execute>[0]);
}

// A change that names labels keeps the others; a label already there is not repeated. Catches the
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

// A 404 of the service becomes one `taskId` refusal, so the chat learns nothing of other users'
// tasks. Catches a service error thrown instead of the refusal.
describe('manage_task refuses an id that is not among the user tasks with one text', () => {
  const taskText =
    "taskId: there is no task with this id among the user's tasks";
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
      text: "parentId: there is no task with this id among the user's tasks",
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

// The tool sends the comment to the agent only when the task has a
// live conversation and he did not keep the comment on the task. Catches a comment that fails on a task with no live
// conversation, or ignores forward: false.
describe('manage_task decides whether a comment goes to the agent', () => {
  it.each<{
    name: string;
    forwardTo: string | null;
    forward?: boolean;
    secondLine: string;
  }>([
    {
      name: 'a live conversation elsewhere',
      forwardTo: TASK_CONVERSATION,
      secondLine: 'Comment added and forwarded to the agent. Status: todo.',
    },
    {
      name: 'no live conversation: stays on the task',
      forwardTo: null,
      secondLine: 'Comment added. Status: todo.',
    },
    {
      name: 'forward: false',
      forwardTo: TASK_CONVERSATION,
      forward: false,
      secondLine: 'Comment added. Status: todo.',
    },
  ])('$name', async ({ forwardTo, forward, secondLine }) => {
    const { tracker } = stubTracker(forwardTo);
    const result = await manageTask(tracker)({
      action: 'comment',
      taskId: OWN_TASK,
      comment: 'Logs collected',
      ...(forward === undefined ? {} : { forward }),
    });
    expect(result).toMatchObject({ kind: 'done', outcome: 'success' });
    expect(result.kind === 'done' ? result.text.split('\n')[1] : null).toBe(
      secondLine,
    );
  });
});

// Catches a field of another action dropped in silence: the model would report a change that was
// never made.
describe('manage_task takes only the fields of the action', () => {
  it.each<{ name: string; args: object; accepted: boolean }>([
    {
      name: 'a change of one field',
      args: { action: 'change', taskId: OWN_TASK, dueDate: null },
      accepted: true,
    },
    {
      name: 'a change without a field',
      args: { action: 'change', taskId: OWN_TASK },
      accepted: false,
    },
    {
      name: "a create with a change's status",
      args: { action: 'create', title: 'Alerts', status: 'done' },
      accepted: false,
    },
    {
      name: "a delete with a delegation's agent",
      args: { action: 'delete', taskId: OWN_TASK, agentId: 'agent-x' },
      accepted: false,
    },
  ])('$name', ({ args, accepted }) => {
    expect(TaskToolArgsSchema.safeParse(args).success).toBe(accepted);
  });
});

// A delegation the send refuses is a refusal the model can act on, not a
// tool error. Catches a chip out of reach or a refused start thrown on, or reported with the wrong reason.
describe('a refused delegation becomes the refusal of its cause', () => {
  it.each<{ name: string; error: unknown; expected: object }>([
    {
      name: 'the agent is out of reach',
      error: apiError(404, 'RECORD_NOT_FOUND', 'Record not found'),
      expected: { kind: 'refused', reason: 'agent_not_visible' },
    },
    {
      name: "the agent's model refuses the start",
      error: new AgentsError('START_REFUSED', 'Start refused', {
        refusal: { reason: 'model_disabled', model: 'gpt-x' },
      }),
      expected: {
        kind: 'refused',
        reason: 'model_disabled',
        text: 'agentId: the agent cannot start work on the task: model_disabled (model gpt-x)',
      },
    },
    {
      name: 'the task was deleted meanwhile',
      error: apiError(404, 'TRACKER_TASK_NOT_FOUND', 'Task not found'),
      expected: {
        kind: 'refused',
        reason: 'invalid_arguments',
        text: "taskId: there is no task with this id among the user's tasks",
      },
    },
  ])('$name', ({ error, expected }) => {
    expect(delegationRefusalOf(error)).toMatchObject(expected);
  });
});
