import preview from '#.storybook/preview';

import { Separator } from '@ui/elements/separator';

const meta = preview.meta({
  title: 'Components/Page layout/Separator',
  component: Separator,
  parameters: {
    docs: {
      description: {
        component:
          'A line between groups that have no heading of their own. It separates and is not focusable.',
      },
    },
  },
});

export const Horizontal = meta.story({
  render: () => (
    <div className="flex w-72 flex-col gap-2 text-ui">
      <span>Above</span>
      <Separator />
      <span>Below</span>
    </div>
  ),
});

export const Vertical = meta.story({
  render: () => (
    <div className="flex h-6 items-center gap-2 text-ui">
      <span>Left</span>
      <Separator orientation="vertical" />
      <span>Right</span>
    </div>
  ),
});
