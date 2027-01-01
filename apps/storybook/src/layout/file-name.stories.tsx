import preview from '#.storybook/preview';

import { FileNameSlot } from '@ui/elements/file-name';

const meta = preview.meta({
  title: 'Components/Images and files/File name',
  component: FileNameSlot,
  args: { children: 'incident-review.pdf' },
  parameters: {
    docs: {
      description: {
        component:
          'The place of a file name in a card of a file. It takes the room left in its row.',
      },
    },
  },
  render: (args) => (
    <div className="flex w-64">
      <FileNameSlot {...args} />
    </div>
  ),
});

export const Default = meta.story();

export const Truncated = meta.story({
  args: {
    className: 'truncate',
    children: 'incident-review-of-the-checkout-service-november-final.pdf',
  },
});
