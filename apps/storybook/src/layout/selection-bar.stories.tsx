import preview from '#.storybook/preview';
import { createRef } from 'react';

import { markItemsOf, type ThreadListEntry } from '@overture-os/client';

import { SelectionBar } from '@ui/elements/selection-bar';

const entry = (
  id: string,
  overrides: Partial<ThreadListEntry> = {},
): ThreadListEntry => ({
  id,
  remoteId: id,
  title: 'Checkout is slow',
  activityAt: 0,
  forkable: true,
  origin: null,
  executor: null,
  state: null,
  answered: true,
  titleSetByHand: false,
  projectId: null,
  notificationLevel: null,
  ...overrides,
});

const meta = preview.meta({
  title: 'Components/Tables and lists/Selection bar',
  component: SelectionBar,
  args: {
    entries: [entry('a'), entry('b', { state: 'new_answer' })],
    actions: {
      marksOf: (row) => markItemsOf({ ...row, onScreen: false }),
      archive: (rows) => Promise.resolve([...rows]),
      restore: (rows) => Promise.resolve([...rows]),
      delete: () => Promise.resolve(0),
      mark: () => Promise.resolve(0),
    },
    onSendMessage: () => undefined,
    sendButtonRef: createRef<HTMLButtonElement>(),
    onClear: () => undefined,
    onRemoving: () => () => undefined,
    onRestored: () => undefined,
  },
  parameters: {
    docs: {
      description: {
        component: `The bar over the history list while rows are selected: the number and six icon buttons, each row action applied to all of them.

- The buttons are busy while the requests run. One notice tells the outcome and the selection is taken off.
- Archiving offers "Restore" in its notice for 6 seconds. Deleting asks first, and "Cancel" has the focus.
- Every button is named in its tooltip. "Send message" that only training chats are selected for stays in the Tab order and tells why.
- The number of selected rows is announced as a status.`,
      },
    },
  },
  decorators: [
    (Story) => (
      <div className="w-72 bg-sidebar">
        <Story />
      </div>
    ),
  ],
});

export const Selected = meta.story();

export const OnlyTrainings = meta.story({
  args: { entries: [entry('t', { forkable: false })] },
});
