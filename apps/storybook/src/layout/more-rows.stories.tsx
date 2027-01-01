import preview from '#.storybook/preview';

import { MoreRows } from '@ui/elements/more-rows';

const meta = preview.meta({
  title: 'Components/Tables and lists/More rows',
  component: MoreRows,
  args: {
    count: 3,
    children: ['Write the report', 'Send it to the team', 'Close the task'].map(
      (text) => (
        <li key={text} className="min-h-7 px-1 text-ui">
          {text}
        </li>
      ),
    ),
  },
  parameters: {
    docs: {
      description: {
        component: `The last row of a short list in a card or a widget: "N more" opens the rest in place. A page's list that reads the next page uses "Show more" instead.

The row is a button that says whether the rest is open.`,
      },
    },
  },
  render: (args) => (
    <ul className="w-72">
      <li className="min-h-7 px-1 text-ui">Read the error log</li>
      <MoreRows {...args} />
    </ul>
  ),
});

export const Closed = meta.story();

export const Open = meta.story({
  play: ({ canvasElement }) => {
    canvasElement.querySelector('button')?.click();
  },
});
