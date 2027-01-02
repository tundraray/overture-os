import preview from '#.storybook/preview';
import { delay, http, HttpResponse } from 'msw';

import type { ActivitySummary } from '@overture-os/contracts';
import { conversationView } from '@overture-os/contracts/testing';

import { apiError } from '@/test/api-error';
import { ActivityTab } from '@ui/features/activities/activity-tab';
import { ShellServicesProvider } from '@ui/testing/shell-services';
import { SignedIn, WebShell } from '../environments';
import { reads } from '../handlers';
import { PanelTab } from '../testing/panel-tab';
import { press } from '../testing/play';

import { ACTIVITIES, activityView } from './activity-data';

const list = (activities: ActivitySummary[]) =>
  http.get('/api/assistant/activities', () =>
    HttpResponse.json({ activities }),
  );

const meta = preview.meta({
  title: 'Blocks/Activities and agent tab/Activity tab',
  component: ActivityTab,
  args: { threadId: 't1', activityId: null },
  render: (args) => (
    <ShellServicesProvider>
      <SignedIn>
        <PanelTab>
          <ActivityTab {...args} />
        </PanelTab>
      </SignedIn>
    </ShellServicesProvider>
  ),
  parameters: {
    layout: 'fullscreen',
    docs: {
      story: { inline: false, height: '560px' },
      description: {
        component: [
          'What the assistant works on: the list by the day of the last change, or one activity in its place. The list and its filter stay while an activity is open, so the way back finds both.',
          '',
          '- A row shows its status or the next run it waits for, then the pause and why the last run did not start, then the last entry, cut at two lines, with the time it was written. A waiting decision is bold.',
          '- “Show” filters by status, the switch hides what is in progress and waits for its next run. Nothing left by the filter is announced as a status.',
          '- The list is one flat list: a row that moves to another day keeps focus.',
          '- Opening an activity moves focus to “Back to list”; going back returns it to the row that was open.',
        ].join('\n'),
      },
    },
  },
  beforeEach: ({ msw }) => {
    msw.use(list(ACTIVITIES));
  },
});

export const List = meta.story();

export const OpenActivity = meta.story({
  tags: ['!autodocs'],
  args: { activityId: 'a2' },
  beforeEach: ({ msw }) => {
    msw.use(
      http.get('/api/assistant/activities/:id', () =>
        HttpResponse.json(activityView()),
      ),
    );
  },
});

/** The tab in the side panel of the app: a row opens the activity and “Back to list” returns. */
export const InTheApp = meta.story({
  tags: ['!autodocs'],
  render: () => (
    <WebShell path="/chat/t1" tab={{ kind: 'activity', activityId: null }} />
  ),
  ...reads(
    conversationView(),
    list(ACTIVITIES),
    http.get('/api/assistant/activities/:id', () =>
      HttpResponse.json(activityView()),
    ),
  ),
});

export const NothingShown = meta.story({
  tags: ['!autodocs'],
  beforeEach: ({ msw }) => {
    msw.use(list(ACTIVITIES.slice(1, 2)));
  },
  play: press('[role="switch"]'),
});

export const Empty = meta.story({
  tags: ['!autodocs'],
  beforeEach: ({ msw }) => {
    msw.use(list([]));
  },
});

export const Loading = meta.story({
  tags: ['!autodocs'],
  beforeEach: ({ msw }) => {
    msw.use(http.get('/api/assistant/activities', () => delay('infinite')));
  },
});

export const LoadFailed = meta.story({
  tags: ['!autodocs'],
  beforeEach: ({ msw }) => {
    msw.use(
      http.get('/api/assistant/activities', () =>
        apiError(500, 'INTERNAL', 'Internal error'),
      ),
    );
  },
});

export const Narrow = meta.story({
  tags: ['!autodocs'],
  globals: { viewport: { value: 'mobile2' } },
});
