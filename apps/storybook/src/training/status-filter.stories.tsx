import preview from '#.storybook/preview';
import { useState } from 'react';

import {
  StatusFilter,
  type StatusChoice,
} from '@ui/features/activities/status-filter';
import { press } from '../testing/play';

function Filter({ initial = 'all' }: { initial?: StatusChoice }) {
  const [value, setValue] = useState(initial);
  return <StatusFilter value={value} onChange={setValue} />;
}

const meta = preview.meta({
  title: 'Blocks/Activities and agent tab/Status filter',
  component: Filter,
  parameters: {
    docs: {
      description: {
        component:
          '“Show” of the activities: every one, or the ones of one status, each with the icon the rows use. A listbox named for what it filters.',
      },
    },
  },
});

export const All = meta.story();

export const OneStatus = meta.story({ args: { initial: 'needs_decision' } });

export const Open = meta.story({
  play: press('button[role="combobox"]'),
  tags: ['!autodocs'],
});
