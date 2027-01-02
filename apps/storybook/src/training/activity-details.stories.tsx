import preview from '#.storybook/preview';
import { delay, http, HttpResponse } from 'msw';
import { fn } from 'storybook/test';

import type { ActivityView } from '@overture-os/contracts';

import { apiError } from '@/test/api-error';
import { ActivityDetails } from '@ui/features/activities/activity-details';
import { ShellServicesProvider } from '@ui/testing/shell-services';
import { SignedIn } from '../environments';
import { PanelTab } from '../testing/panel-tab';

import { activityView } from './activity-data';

const activity = (view: ActivityView) =>
  http.get('/api/assistant/activities/:id', () => HttpResponse.json(view));

const meta = preview.meta({
  title: 'Blocks/Activities and agent tab/Activity details',
  component: ActivityDetails,
  args: { threadId: 't1', activityId: 'a2', onBack: fn() },
  decorators: [
    (Story) => (
      <ShellServicesProvider>
        <SignedIn>
          <PanelTab>
            <Story />
          </PanelTab>
        </SignedIn>
      </ShellServicesProvider>
    ),
  ],
  parameters: {
    layout: 'fullscreen',
    docs: {
      story: { inline: false, height: '560px' },
      description: {
        component:
          'One activity of the assistant under “Back to list”, read only: the user replies and corrects in the conversation. Its title, status, how it repeats, what its runs may do and why the last one did not start, and the goal stay above the feed; a long goal scrolls inside half of the tab. The feed holds the words of the user and the assistant, the entries and the runs, the latest at the bottom: it opens at its end, takes focus to scroll from the keyboard, and stays in place for a reader who scrolled up. A long text is folded. A linked record that is deleted or closed to the user is named in words, without a link. A missing activity is announced as a status; a failed re-read keeps what was read under a line with “Retry”.',
      },
    },
  },
  beforeEach: ({ msw }) => {
    msw.use(activity(activityView()));
  },
});

export const Scheduled = meta.story();

export const PausedWithRefusal = meta.story({
  tags: ['!autodocs'],
  beforeEach: ({ msw }) => {
    const view = activityView();

    msw.use(
      activity(
        activityView({
          time: {
            ...view.time!,
            nextRunAt: null,
            paused: true,
            lastRefusal: 'model_unavailable',
          },
        }),
      ),
    );
  },
});

export const NeedsDecision = meta.story({
  tags: ['!autodocs'],
  beforeEach: ({ msw }) => {
    msw.use(activity(activityView({ status: 'needs_decision', time: null })));
  },
});

export const LongGoal = meta.story({
  tags: ['!autodocs'],
  beforeEach: ({ msw }) => {
    const { goal } = activityView();
    msw.use(activity(activityView({ goal: Array(20).fill(goal).join('\n') })));
  },
});

export const Loading = meta.story({
  tags: ['!autodocs'],
  beforeEach: ({ msw }) => {
    msw.use(http.get('/api/assistant/activities/:id', () => delay('infinite')));
  },
});

export const Gone = meta.story({
  tags: ['!autodocs'],
  beforeEach: ({ msw }) => {
    msw.use(
      http.get('/api/assistant/activities/:id', () =>
        apiError(404, 'ACTIVITY_NOT_FOUND', 'Activity not found'),
      ),
    );
  },
});

export const LoadFailed = meta.story({
  tags: ['!autodocs'],
  beforeEach: ({ msw }) => {
    msw.use(
      http.get('/api/assistant/activities/:id', () =>
        apiError(500, 'INTERNAL', 'Internal error'),
      ),
    );
  },
});

export const Narrow = meta.story({
  tags: ['!autodocs'],
  globals: { viewport: { value: 'mobile2' } },
});
