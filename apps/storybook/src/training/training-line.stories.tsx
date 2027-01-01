import preview from '#.storybook/preview';

import { TrainingLine } from '@ui/features/training/training-line';

const meta = preview.meta({
  title: 'Blocks/Training/Training line',
  component: TrainingLine,
  args: { testRun: false },
  parameters: {
    docs: {
      description: {
        component:
          'Stands in place of the message field where a training or a test run takes no message: a replay of a past task, the trainer of a test run and the agents below it. The training’s own conversation has its footer instead.',
      },
    },
  },
});

export const Replay = meta.story();

export const TestRun = meta.story({ args: { testRun: true } });
