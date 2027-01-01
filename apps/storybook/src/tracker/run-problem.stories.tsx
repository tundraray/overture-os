import preview from '#.storybook/preview';

import { RunProblem } from '@ui/features/tracker/run-problem';

const meta = preview.meta({
  title: 'Blocks/Tasks/Run problem',
  component: RunProblem,
  args: { text: "Didn't start: the agent is unavailable" },
  decorators: [
    (Story) => (
      <div className="w-64 p-4">
        <Story />
      </div>
    ),
  ],
  parameters: {
    docs: {
      description: {
        component:
          'The line that says why a run did not start or failed. The reason wraps and is never cut; the icon repeats what the words say.',
      },
    },
  },
});

export const NotStarted = meta.story();

export const LongText = meta.story({
  args: {
    text: "Didn't start: the chat was deleted or doesn't accept messages",
  },
});
