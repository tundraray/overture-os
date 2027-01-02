import preview from '#.storybook/preview';
import { ClockIcon } from 'lucide-react';

import { FeedEvent } from '@ui/features/activities/feed-event';
import { TrackerStatusGlyph } from '@ui/features/tracker/tracker-status';

const meta = preview.meta({
  title: 'Blocks/Activities and agent tab/Feed event',
  component: FeedEvent,
  args: { time: 'Oct 28, 09:00' },
  parameters: {
    docs: {
      description: {
        component:
          'An event of a feed: one caption line with an icon, what happened or who wrote when a word says it, and the time at its end. An entry that changed nothing shows its time alone; a message names its author; a run has the clock, one that did not start says why.',
      },
    },
  },
});

export const TimeOnly = meta.story();

export const WithStatus = meta.story({
  args: {
    icon: <TrackerStatusGlyph status="done" />,
    children: 'Done',
  },
});

export const Author = meta.story({ args: { children: 'You' } });

export const Run = meta.story({
  args: {
    icon: <ClockIcon aria-hidden className="mt-0.5 size-3.5 shrink-0" />,
    children: 'Run',
  },
});

export const RefusedRun = meta.story({
  args: {
    icon: <TrackerStatusGlyph status="failed" />,
    children: (
      <span className="text-destructive">
        Didn’t start: the agent is unavailable
      </span>
    ),
  },
});
