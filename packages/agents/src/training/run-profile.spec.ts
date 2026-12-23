import { CODE_RUN_TASK_TYPE } from '@overture-os/contracts';
import type { ModelCallRow, RunEntryCount } from '@overture-os/db';
import type { Task } from '@overture-os/runtime';

import { readRunProfile } from './run-profile';

const START = new Date('2026-12-13T10:00:00Z');

const task = (
  taskId: string,
  parentId: string | null,
  depth: number,
  stepNo: number,
) =>
  ({
    taskId,
    type: 'agent',
    parentId,
    depth,
    stepNo,
    status: 'completed',
    createdAt: START,
    updatedAt: START,
    finishedAt: new Date(START.getTime() + 90_000),
  }) as Task;

/** A chat above the run; the run handed work to two subagents, and one of them to its own. */
const TREE = [
  task('chat', null, 0, 9),
  task('run', 'chat', 1, 4),
  task('first', 'run', 2, 3),
  task('second', 'run', 2, 2),
  task('nested', 'first', 3, 1),
];

const call = (
  taskId: string,
  model: string,
  costUsd: number,
): ModelCallRow => ({
  taskId,
  model,
  inputTokens: 100,
  outputTokens: 10,
  cacheReadTokens: 80,
  cacheWriteTokens: 5,
  costUsd,
});

const CALLS = [
  call('chat', 'big', 8),
  call('run', 'big', 1),
  call('first', 'small', 0.5),
  call('second', 'small', 0.25),
  call('nested', 'small', 0.125),
];

const result = (
  outcome: string,
  refusalReason: string | null = null,
  mcp = false,
): RunEntryCount => ({
  outcome,
  refusalReason,
  mcp,
  count: 1,
});

/** The run's profile over stub reads that return a row once per id asked, so an id asked twice counts twice. */
function profile(entries: readonly RunEntryCount[], tree = TREE) {
  return readRunProfile(
    {
      modelCalls: {
        listTasks: async (ids) =>
          ids.flatMap((id) => CALLS.filter((one) => one.taskId === id)),
      },
      messages: { runEntryCounts: async () => [...entries] },
    },
    tree,
    'run',
  );
}

// Run profile. Catches: a call of the subtree counted twice or one above the run counted; the cache added to the
// input; a subagent's spend not shown apart; an ended call put in the wrong error kind.
describe('the profile of a run', () => {
  it('counts every call of the run and the agents below it once, cache apart', async () => {
    const numbers = await profile([]);
    expect(numbers).toMatchObject({
      ending: 'completed',
      durationMs: 90_000,
      steps: 10,
      modelCalls: 4,
      subagents: 3,
      depth: 2,
      inputTokens: 400,
      outputTokens: 40,
      cacheReadTokens: 320,
      cacheWriteTokens: 20,
      costUsd: 1.875,
      models: [
        { model: 'big', calls: 1, costUsd: 1 },
        { model: 'small', calls: 3, costUsd: 0.875 },
      ],
      agents: [
        { taskId: 'run', costUsd: 1 },
        { taskId: 'first', costUsd: 0.5 },
        { taskId: 'second', costUsd: 0.25 },
        { taskId: 'nested', costUsd: 0.125 },
      ],
    });
  });

  it.each([
    [
      'refused invalid_arguments',
      result('refused', 'invalid_arguments'),
      'invalidArguments',
    ],
    ['refused run_limit', result('refused', 'run_limit'), 'limits'],
    ['refused depth_limit', result('refused', 'depth_limit'), 'limits'],
    ['refused repeated_call', result('refused', 'repeated_call'), 'limits'],
    ['refused no_access', result('refused', 'no_access'), 'refusals'],
    ['rejected', result('rejected'), 'refusals'],
    [
      'transport_failure',
      result('transport_failure', null, true),
      'connection',
    ],
    ['auth_required', result('auth_required', null, true), 'connection'],
    [
      'tool_error of an MCP tool',
      result('tool_error', null, true),
      'connection',
    ],
    ['tool_error of a script', result('tool_error'), 'procedures'],
    ['success', result('success'), null],
  ])('%s -> %s', async (_name, entry, kind) => {
    const { errors, toolCalls } = await profile([entry]);
    expect(toolCalls).toBe(1);
    expect(errors).toEqual({
      invalidArguments: kind === 'invalidArguments' ? 1 : 0,
      refusals: kind === 'refusals' ? 1 : 0,
      connection: kind === 'connection' ? 1 : 0,
      limits: kind === 'limits' ? 1 : 0,
      procedures: kind === 'procedures' ? 1 : 0,
    });
  });

  // The answer «in the background» counts as a success, so only the script's task tells the failure.
  it("a background script's own failure -> procedures, a stopped one -> nothing", async () => {
    const script = (taskId: string, end: Partial<Task>) => ({
      ...task(taskId, 'first', 3, 1),
      type: CODE_RUN_TASK_TYPE,
      ...end,
    });
    const { errors, subagents } = await profile(
      [],
      [
        ...TREE,
        script('broken', {
          status: 'failed',
          failure: { reason: 'script_failed', message: 'exception: boom' },
        }),
        script('stopped', { status: 'stopped' }),
      ],
    );
    expect(errors.procedures).toBe(1);
    expect(subagents).toBe(3);
  });
});
