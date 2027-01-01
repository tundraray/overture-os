import preview from '#.storybook/preview';
import { BellIcon } from 'lucide-react';

import { RailBadge } from '@ui/elements/rail-badge';

const meta = preview.meta({
  title: 'Components/Navigation/Rail badge',
  component: RailBadge,
  args: { count: 3 },
  parameters: {
    docs: {
      description: {
        component: `The counter on a rail button, such as the bell. Over 99 it reads "99+". It changes in place, without animation.

The badge is hidden from screen readers: the button's name says the number.`,
      },
    },
  },
  render: ({ count }) => (
    <div className="bg-frame p-4">
      <button
        type="button"
        aria-label={`Notifications, ${count} new`}
        className="relative flex size-9 items-center justify-center rounded-md"
      >
        <BellIcon aria-hidden className="size-4" />
        <RailBadge count={count} />
      </button>
    </div>
  ),
});

export const Few = meta.story();

export const TwoDigits = meta.story({ args: { count: 42 } });

export const Over99 = meta.story({ args: { count: 250 } });
