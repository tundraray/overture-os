import type { ActivitySummary, ActivityView } from '@overture-os/contracts';

import { hoursAgo } from '../testing/hours-ago';

const SCHEDULE: ActivitySummary['time'] = {
  nextRunAt: '2027-01-04T06:00:00.000Z',
  paused: false,
  lastRefusal: null,
  when: {
    rule: { kind: 'daily', time: '09:00' },
    timeZone: 'Europe/Berlin',
    endDate: null,
  },
};

const summary = (
  id: string,
  title: string,
  status: ActivitySummary['status'],
  text: string,
  hours: number,
  time: ActivitySummary['time'] = null,
): ActivitySummary => ({
  id,
  title,
  status,
  time,
  lastEntry: { text, at: hoursAgo(hours) },
});

export const ACTIVITIES: ActivitySummary[] = [
  summary(
    'a1',
    'Move the team meeting to Thursday',
    'needs_decision',
    'Two people cannot come on Thursday. Which time should I offer?',
    0.5,
  ),
  summary(
    'a2',
    'Watch the payment errors',
    'in_progress',
    'Checked this morning: nothing new.',
    3,
    SCHEDULE,
  ),
  summary(
    'a3',
    'Prepare the review of the incidents of the week for the whole payments team and its neighbours',
    'in_progress',
    'Four of five incidents have a cause. The fifth waits for the logs of the gateway, which its owner sends on request.',
    26,
    {
      ...SCHEDULE,
      nextRunAt: null,
      paused: true,
      lastRefusal: 'model_unavailable',
    },
  ),
  summary('a4', 'Book the room for the demo', 'done', 'Booked room 4.', 30),
  summary(
    'a5',
    'Send the report to the auditors',
    'failed',
    'The mail server refused the attachment.',
    100,
  ),
  summary(
    'a6',
    'Collect the vacation dates',
    'cancelled',
    'You cancelled it.',
    400,
  ),
];

export const activityView = (
  overrides: Partial<ActivityView> = {},
): ActivityView => ({
  ...ACTIVITIES[1]!,
  goal: 'Every morning, look at the errors of the payment services and tell me when a new cause appears.',
  entries: [
    {
      id: 'e3',
      at: hoursAgo(3),
      text: 'Checked this morning: nothing new.',
      status: null,
      links: [
        {
          state: 'open',
          kind: 'document',
          title: 'Errors of the payment services',
          href: '/chat/t2?document=7',
        },
        { state: 'open', kind: 'chat', title: '', href: '/chat/t3' },
      ],
    },
    {
      id: 'e2',
      at: hoursAgo(28),
      text: 'Found a new cause and opened a task for it.',
      status: 'in_progress',
      links: [
        { state: 'deleted', kind: 'task' },
        { state: 'unavailable', kind: 'agent' },
      ],
    },
    {
      id: 'e1',
      at: hoursAgo(75),
      text: 'Started watching.',
      status: 'in_progress',
      links: [],
    },
  ],
  ...overrides,
});
