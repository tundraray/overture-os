import { expect, it } from 'vitest';

import {
  behaviourProfile,
  type ProfiledCall,
  type ProfiledRun,
} from './behaviour-profile';
import { noErrors } from './run-profile';

const call = (taskId: string, tool: string, args: unknown): ProfiledCall => ({
  conversation: 'run',
  taskId,
  callId: 'c',
  tool,
  server: 'crm',
  args,
  chars: 1,
});

it('the calls of each task read as steps with how many of them differ by arguments', () => {
  const run = {
    conversation: 'run',
    profile: {
      errors: noErrors(),
      agents: [
        { taskId: 'run', costUsd: 0 },
        { taskId: 'helper', costUsd: 0 },
      ],
      calls: [],
    },
  } as unknown as ProfiledRun;

  const { sequences } = behaviourProfile(
    [
      call('run', 'search', { q: 'a' }),
      call('run', 'read', { id: 1, full: true }),
      call('run', 'read', { id: 2, full: true }),
      call('run', 'read', { full: true, id: 1 }),
      call('run', 'search', { q: 'b' }),
      call('helper', 'search', { q: 'a' }),
    ],
    [run],
  );

  const step = (tool: string, calls: number, differentArgs: number) => ({
    tool,
    server: 'crm',
    calls,
    differentArgs,
  });

  expect(sequences).toEqual([
    {
      conversation: 'run',
      taskId: 'run',
      steps: [step('search', 1, 1), step('read', 3, 2), step('search', 1, 1)],
    },
    { conversation: 'run', taskId: 'helper', steps: [step('search', 1, 1)] },
  ]);
});
