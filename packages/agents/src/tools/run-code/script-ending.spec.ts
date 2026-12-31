import { CODE_RUN_TASK_TYPE } from '@overture-os/contracts';
import type { Task } from '@overture-os/runtime';

import {
  backgroundScriptsOf,
  scriptEndingOf,
  STOPPED_BY_USER,
} from './script-ending';

const failed = (reason: string, message: string) => ({
  status: 'failed' as const,
  result: null,
  failure: { reason, message },
});

// Catches: a script lost with the server, or cut off by the runtime, told to the agent as the script's own error.
describe('the ending of a background script', () => {
  it.each<[string, Pick<Task, 'status' | 'result' | 'failure'>, object]>([
    [
      'a result as it is',
      {
        status: 'completed',
        result: { outcome: 'empty', text: '', output: 'printed' },
        failure: null,
      },
      { outcome: 'empty', text: '', output: 'printed' },
    ],
    [
      "the script's own failure",
      failed('script_failed', 'exception: boom'),
      { outcome: 'tool_error', text: 'exception: boom' },
    ],
    [
      'a stop',
      { status: 'stopped', result: null, failure: null },
      {
        outcome: 'interrupted',
        interruption: 'stopped',
        text: expect.stringMatching(/^the run was stopped\./),
      },
    ],
    [
      "the user's stop, which the agent must not undo",
      { status: 'stopped', result: null, failure: STOPPED_BY_USER },
      {
        outcome: 'interrupted',
        interruption: 'stopped',
        text: expect.stringMatching(
          /^the user stopped the run\..*Do not start it again/,
        ),
      },
    ],
    [
      'a run lost with the server',
      failed('restarted', 'the run was interrupted'),
      { outcome: 'interrupted', interruption: 'restarted' },
    ],
    [
      "a reason of the runtime's own",
      failed('step_timeout', 'the step took too long'),
      { outcome: 'interrupted', interruption: 'restarted' },
    ],
  ])('%s', (_name, task, expected) => {
    expect(scriptEndingOf(task)).toMatchObject(expected);
  });
});

// Catches: a finished script the user sees without its outcome, and a script of another agent of the same tree.
it("an agent's scripts are its own, by start time, a finished one with its outcome", () => {
  const script = (
    taskId: string,
    parentId: string,
    startedAt: string,
    end: Partial<Task>,
  ) =>
    ({
      taskId,
      type: CODE_RUN_TASK_TYPE,
      parentId,
      status: 'running',
      result: null,
      failure: null,
      finishedAt: null,
      input: {
        callId: `call-${taskId}`,
        title: taskId,
        script: null,
        startedAt,
      },
      ...end,
    }) as Task;

  const tree = [
    { taskId: 'root', type: 'chat', parentId: null } as Task,
    script('later', 'root', '2026-12-23T10:05:00.000Z', {}),
    script('earlier', 'root', '2026-12-23T10:00:00.000Z', {
      status: 'completed',
      result: { outcome: 'success', text: '42', output: 'printed' },
      finishedAt: new Date('2026-12-23T10:04:00.000Z'),
    }),
    script('foreign', 'agent-2', '2026-12-23T10:01:00.000Z', {}),
  ];

  expect(backgroundScriptsOf(tree, 'root')).toEqual([
    {
      id: 'earlier',
      callId: 'call-earlier',
      title: 'earlier',
      script: null,
      startedAt: '2026-12-23T10:00:00.000Z',
      state: 'finished',
      finishedAt: '2026-12-23T10:04:00.000Z',
      outcome: 'success',
      text: '42',
      output: 'printed',
    },
    {
      id: 'later',
      callId: 'call-later',
      title: 'later',
      script: null,
      startedAt: '2026-12-23T10:05:00.000Z',
      state: 'running',
    },
  ]);
});
