import preview from '#.storybook/preview';

import type { TrainingView } from '@overture-os/contracts';

import { CheckTasks } from '@ui/features/training/check-tasks';
import {
  checkSides,
  latestSides,
  type TaskKind,
} from '@ui/features/training/training-items';
import { ShellServicesProvider } from '@ui/testing/shell-services';
import { pressButton, text } from '../testing/play';

import {
  runningTraining,
  stoppedTraining,
  testRunView,
  trainingView,
} from './data';

/** The tasks of the last check of `view`. */
const tasksOf = (view: TrainingView, kind: TaskKind) => {
  const check = view.checks.at(-1)!;
  return {
    args: {
      tasks: check.tasks,
      kind,
      rows: kind === 'test' ? latestSides(view.checks) : checkSides(check),
      compared: checkSides(check),
    },
  };
};

const meta = preview.meta({
  title: 'Blocks/Training/Check tasks',
  component: CheckTasks,
  args: { ...tasksOf(trainingView(), 'task').args, opensRuns: true },
  decorators: [
    (Story) => (
      <ShellServicesProvider>
        <div className="max-w-[480px]">
          <Story />
        </div>
      </ShellServicesProvider>
    ),
  ],
  parameters: {
    docs: {
      description: {
        component: [
          'The tasks of a check, or the tests of a new agent: under each a line per version with the criteria it met and its run, and folded, every criterion with its answers and the scores.',
          '',
          '- An excluded task is not listed and leaves its number free.',
          '- A test also has its verdict. One that could not be checked says what stopped it.',
          '- A run opens over the panel like any subagent; the runs of a deleted agent do not open.',
        ].join('\n'),
      },
    },
  },
});

export const Tasks = meta.story();

export const DetailsOpen = meta.story({
  tags: ['!autodocs'],
  play: pressButton(() =>
    text('library.check.detailsName', { kind: 'task', number: 1 }),
  ),
});

export const Running = meta.story({
  tags: ['!autodocs'],
  ...tasksOf(runningTraining(), 'task'),
});

export const Stopped = meta.story({
  tags: ['!autodocs'],
  ...tasksOf(stoppedTraining(), 'task'),
});

export const Tests = meta.story({
  tags: ['!autodocs'],
  ...tasksOf(testRunView(), 'test'),
});

export const AgentDeleted = meta.story({
  tags: ['!autodocs'],
  args: { opensRuns: false },
});
