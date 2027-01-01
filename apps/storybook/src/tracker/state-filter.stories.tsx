import preview from '#.storybook/preview';
import { useState } from 'react';

import {
  StateFilter,
  type StateChoice,
} from '@ui/features/tracker/state-filter';
import { text } from '../testing/play';

function Demo({ initial = 'all' }: { initial?: StateChoice }) {
  const [value, setValue] = useState(initial);
  return (
    <div className="flex min-h-96 items-start justify-end p-4">
      <StateFilter value={value} onChange={setValue} />
    </div>
  );
}

const meta = preview.meta({
  title: 'Blocks/Tasks/State filter',
  component: Demo,
  parameters: {
    docs: {
      description: {
        component: `"Show" in the header of "Tasks": every task, or those in one state. Exactly one value is chosen.

- "All" stands first, then the states, each with the icon and word of its [status](?path=/docs/blocks-tasks-tracker-status--docs); the chosen one has a check.
- While a state is chosen its word stands on the button, so it is seen that not every row is shown.
- The button is a menu button named "Show: {item}"; the items are radio menu items and the current one is checked.
- ↑ and ↓ move over the items, Enter chooses, Esc closes without a change; focus returns to the button.`,
      },
    },
  },
});

export const All = meta.story();

export const Chosen = meta.story({ args: { initial: 'waiting_for_you' } });

export const Open = meta.story({
  tags: ['!autodocs'],
  args: { initial: 'failed' },
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(
      canvas.getByRole('button', {
        name: text('tracker.list.filter', {
          item: text('tracker.state.failed'),
        }),
      }),
    );
  },
});

export const NarrowOpen = meta.story({
  tags: ['!autodocs'],
  globals: { viewport: { value: 'mobile2' } },
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(
      canvas.getByRole('button', {
        name: text('tracker.list.filter', { item: text('tracker.list.all') }),
      }),
    );
  },
});
