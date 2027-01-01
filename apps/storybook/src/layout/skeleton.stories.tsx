import preview from '#.storybook/preview';

import { Skeleton } from '@ui/elements/skeleton';

const meta = preview.meta({
  title: 'Components/Loading and errors/Skeleton',
  component: Skeleton,
  args: { className: 'h-4 w-64' },
  parameters: {
    docs: {
      description: {
        component: `A pulsing block in the place of content that is still read. It keeps the size of what it stands for, so nothing moves when the content arrives.

The blocks say nothing to a screen reader: the area around them has the status with the loading text.`,
      },
    },
  },
});

export const Line = meta.story();

export const Rows = meta.story({
  render: () => (
    <div
      role="status"
      aria-label="Loading"
      className="flex w-80 flex-col gap-3"
    >
      <Skeleton aria-hidden className="h-5 w-1/2" />
      <Skeleton aria-hidden className="h-4 w-11/12" />
      <Skeleton aria-hidden className="h-4 w-2/3" />
    </div>
  ),
});
