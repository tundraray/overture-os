import preview from '#.storybook/preview';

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
          'An event of a feed of entries: one caption line with an icon, what happened when a word says it, and the time at its end. An entry that changed nothing shows its time alone.',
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
