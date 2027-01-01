import preview from '#.storybook/preview';
import { useState, type ComponentProps } from 'react';

import { RecipientRows, type Recipient } from '@ui/elements/recipient-rows';

const recipient = (
  id: string,
  title: string | undefined,
  state: Recipient['state'] = null,
): Recipient => ({
  id,
  remoteId: id,
  sendKey: id,
  title,
  activityAt: 0,
  forkable: true,
  origin: null,
  executor: null,
  state,
  answered: true,
  titleSetByHand: false,
  projectId: null,
  notificationLevel: null,
});

const ROWS = [
  recipient('a', 'Checkout is slow'),
  recipient('b', 'Weekly digest', 'waiting_for_you'),
  recipient('c', undefined),
];

function Recipients(
  props: Omit<ComponentProps<typeof RecipientRows>, 'labelId'>,
) {
  const [removed, setRemoved] = useState<string[]>([]);
  const { rows, onRemove } = props;
  return (
    <div className="w-96">
      <p id="recipients" className="text-caption">
        Recipients
      </p>
      <RecipientRows
        {...props}
        labelId="recipients"
        rows={rows.filter((row) => !removed.includes(row.id))}
        onRemove={
          onRemove === null ? null : (id) => setRemoved([...removed, id])
        }
      />
    </div>
  );
}

const meta = preview.meta({
  title: 'Components/Tables and lists/Recipient rows',
  component: Recipients,
  args: {
    rows: ROWS,
    onRemove: () => undefined,
    refusalText: () => 'The conversation is in the archive.',
  },
  parameters: {
    docs: {
      description: {
        component: `The conversations one message goes to. After a send the refused ones stand first, each with its reason.

- The list scrolls by itself. With nothing to remove, a list that scrolls takes focus, so the arrow keys scroll it.
- Removing a recipient moves focus to the next row's button, else the previous one's.
- The button is named "Remove {title}"; a conversation without a title is named as such.`,
      },
    },
  },
});

export const BeforeSending = meta.story();

export const AfterSending = meta.story({
  args: {
    onRemove: null,
    rows: [
      { ...ROWS[0]!, refusal: null },
      { ...ROWS[1]!, refusal: { cause: 'archived' } },
    ],
  },
});

export const LongScrollingList = meta.story({
  args: {
    onRemove: null,
    rows: Array.from({ length: 12 }, (_, index) =>
      recipient(
        String(index),
        `Conversation ${index + 1} about the incidents of the third week of November`,
      ),
    ),
  },
});
