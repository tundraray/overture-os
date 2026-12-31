import type { Attendance } from '../../tools/tool';

import { modeSections } from './mode-sections';

const USER: Attendance = { kind: 'user' };

function taskRun(access: 'read' | 'full'): Attendance {
  return { kind: 'tracker_task', trackerTaskId: 'task-1', access };
}

type Modes = Parameters<typeof modeSections>[0];

// Red if a mode is not told, or the end of one could not be told from the first line of its section.
describe('each mode of the turn is a section that starts with its own line', () => {
  it.each<[string, Modes, [string, string][]]>([
    [
      'an ordinary turn',
      {
        planMode: false,
        awaitsTrainer: false,
        attendance: USER,
      },
      [],
    ],
    [
      'a training or a review nobody attends',
      {
        planMode: false,
        awaitsTrainer: false,
        attendance: { kind: 'nobody' },
      },
      [],
    ],
    [
      'plan mode and the trainer together',
      {
        planMode: true,
        awaitsTrainer: true,
        attendance: USER,
      },
      [
        [
          'mode:plan',
          'Plan mode is on: the user wants to agree on the steps before anything is changed.',
        ],
        [
          'mode:trainer',
          'The user chose to create and test a new agent with the trainer for their latest message.',
        ],
      ],
    ],
    [
      'a run of a task at its time',
      {
        planMode: false,
        awaitsTrainer: false,
        attendance: taskRun('read'),
      },
      [
        [
          'mode:task_run',
          'This run was started by a task at its time: the user is not here to answer.',
        ],
      ],
    ],
  ])('%s', (_, modes, expected) => {
    expect(
      modeSections(modes).map(({ key, text }) => [key, text.split('\n')[0]]),
    ).toEqual(expected);
  });
});

// Red if an approval of the steps changes or drops the request for the trainer.
it('the approval of the steps ends plan mode and leaves the trainer section word for word', () => {
  const before = modeSections({
    planMode: true,
    awaitsTrainer: true,
    attendance: USER,
  });

  const after = modeSections({
    planMode: false,
    awaitsTrainer: true,
    attendance: USER,
  });

  expect(after).toEqual(before.filter(({ key }) => key === 'mode:trainer'));
});

// Red if a run is told the access of the other level.
it('the run of a task tells what its access level refuses', () => {
  const [read, full] = (['read', 'full'] as const).map(
    (access) =>
      modeSections({
        planMode: false,
        awaitsTrainer: false,
        attendance: taskRun(access),
      })[0]?.text,
  );

  expect(read).toContain('The task may only read');
  expect(full).toContain('The task has full access');
});
