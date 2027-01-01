import preview from '#.storybook/preview';

import { ActivityStatusSchema } from '@overture-os/contracts';

import { ActivityStatusText } from '@ui/features/activities/activity-status-text';

const meta = preview.meta({
  title: 'Blocks/Activities and agent tab/Activity status text',
  component: ActivityStatusText,
  args: { status: 'needs_decision' },
  parameters: {
    docs: {
      description: {
        component:
          'The status of an activity in words. Only the one that waits for the user stands out, by weight.',
      },
    },
  },
});

export const NeedsDecision = meta.story();

export const EveryStatus = meta.story({
  render: () => (
    <ul className="text-muted-foreground text-caption">
      {ActivityStatusSchema.options.map((status) => (
        <li key={status}>
          <ActivityStatusText status={status} />
        </li>
      ))}
    </ul>
  ),
});
