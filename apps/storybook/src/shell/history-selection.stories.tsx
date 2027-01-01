import preview from '#.storybook/preview';
import { fireEvent, screen } from 'storybook/test';

import { ThreadHistoryList } from '@ui/features/shell/history/thread-history-list';
import { uses } from '../handlers';

import { list } from './data';
import { SidebarColumn } from './frame';

const select = (names: RegExp[]) => async () => {
  for (const name of names) {
    const link = await screen.findByRole('link', { name }, { timeout: 5000 });
    await fireEvent.click(link, { ctrlKey: true });
  }
};

const meta = preview.meta({
  title: 'Blocks/Chat list/History selection',
  render: () => <ThreadHistoryList />,
  decorators: [
    (Story) => (
      <SidebarColumn>
        <Story />
      </SidebarColumn>
    ),
  ],
  parameters: {
    docs: {
      description: {
        component: `Several conversations at once: Ctrl/⌘-click or "Select" in a row's menu toggles a row, Shift-click adds the rows from the last selected one in the order on screen. The bar above the list acts on them.

- A selected row is read with ", selected" and carries a check instead of its icon.
- A conversation that leaves the list, also on another device, leaves the selection.
- After the selected rows leave the list, focus goes to a neighbouring row.`,
      },
    },
  },
  ...uses(list()),
});

export const TwoSelected = meta.story({
  play: select([/Payment errors/, /Draft of the weekly report/]),
});
