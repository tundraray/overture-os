import preview from '#.storybook/preview';

import { PlanCompact, type PlanTodo } from '@ui/elements/plan';

const TODOS: PlanTodo[] = [
  {
    id: '1',
    label: 'Split the question into directions',
    status: 'completed',
  },
  {
    id: '2',
    label: 'Collecting data for three directions',
    status: 'in_progress',
    description: 'Releases and rollbacks of the last year for each direction.',
  },
  { id: '3', label: 'Write the answer', status: 'pending' },
];

const meta = preview.meta({
  title: 'Blocks/Agent steps/Plan',
  component: PlanCompact,
  args: { todos: TODOS },
  decorators: [
    (Story) => (
      <div className="max-w-lg">
        <Story />
      </div>
    ),
  ],
  parameters: {
    docs: {
      description: {
        component:
          'The tasks of a plan as a compact list: the first four show, the rest open in place under "N more"; a task with a description is a button that opens it. The rules of the list are those of the run task list.',
      },
    },
  },
});

export const InProgress = meta.story();

export const Opened = meta.story({
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(canvas.getByRole('button'));
  },
});

export const MoreThanFour = meta.story({
  args: {
    todos: [
      ...TODOS,
      { id: '4', label: 'Check the answer', status: 'pending' },
      { id: '5', label: 'Send the report', status: 'pending' },
      {
        id: '6',
        label:
          'A very long task label that does not fit in one line of the plan and is cut at the end of the row',
        status: 'pending',
      },
    ],
  },
});
