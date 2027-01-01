import preview from '#.storybook/preview';
import { fn, screen, userEvent } from 'storybook/test';

import {
  conversationMatch,
  threadSummary,
} from '@overture-os/contracts/testing';

import { ArchiveRow } from '@ui/features/archive/archive-row';
import { InShell } from '../environments';
import { hoursAgo } from '../testing/hours-ago';
import { text } from '../testing/play';

const entry = threadSummary({
  id: 'z1',
  title: 'Migration of the billing system',
  archivedAt: hoursAgo(50),
});

const meta = preview.meta({
  title: 'Blocks/Chat list/Archive row',
  component: ArchiveRow,
  args: {
    entry,
    now: new Date(),
    leaving: false,
    onOpenMatch: fn(),
    onRestore: fn(),
    onRequestDelete: fn(),
  },
  decorators: [
    (Story) => (
      <InShell path="/chat/archive">
        <ul aria-label="Archive" className="max-w-2xl p-4">
          <Story />
        </ul>
      </InShell>
    ),
  ],
  parameters: {
    docs: {
      description: {
        component: `A row of the archive screen only: unlike a row of the history or a search match it has a visible "Restore". The date is when the conversation was archived. The title is not translated; without one it is "New chat".

- The list is named by the screen; a row holds a link and two buttons. The link is named "{title}, archived on {date}", a found one with ", {where}: {snippet}". The buttons are "Restore “{title}” from archive" and "Actions for conversation “{title}”".
- The menu holds "Export to file", "Copy link", a separator and "Delete".
- Tab walks the link, "Restore", "⋯", then the next row; ↑ and ↓ on a link move to the neighbour's link. Esc closes the menu back to "⋯".
- After a row is restored or deleted focus goes to the next row's link, else the previous one, else the page's title. A refused restore brings the row back with a notice.
- The actions do not hide until the pointer is over the row.`,
      },
    },
  },
});

export const Filled = meta.story();

export const LongTitle = meta.story({
  args: {
    entry: threadSummary({
      id: 'z2',
      title:
        'A very long name of an archived conversation about the terms of the contract with the supplier and every amendment to it',
      archivedAt: hoursAgo(200),
    }),
  },
});

export const Untitled = meta.story({
  args: {
    entry: threadSummary({ id: 'z3', title: null, archivedAt: hoursAgo(2) }),
  },
});

export const FoundBySearch = meta.story({
  args: {
    entry: conversationMatch({
      threadId: 'z1',
      title: 'Migration of the billing system',
      archivedAt: hoursAgo(50),
    }),
  },
});

export const Menu = meta.story({
  play: async () => {
    await userEvent.click(
      await screen.findByRole(
        'button',
        {
          name: text('shell.archive.actions', {
            title: 'Migration of the billing system',
          }),
        },
        { timeout: 5000 },
      ),
    );
  },
});

export const NarrowScreen = meta.story({
  globals: { viewport: { value: 'mobile2' } },
});
