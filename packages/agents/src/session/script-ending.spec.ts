import type { Task } from '@overture-os/runtime';

import { scriptEndingOf } from './script-ending';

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
      { outcome: 'interrupted', interruption: 'stopped' },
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
