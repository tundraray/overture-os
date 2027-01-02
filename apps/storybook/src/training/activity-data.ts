import type { ActivitySummary, ActivityView } from '@overture-os/contracts';

import { hoursAgo } from '../testing/hours-ago';
import { LONG_ANSWER } from '../tracker/data';

const SCHEDULE: ActivitySummary['time'] = {
  nextRunAt: '2027-01-04T06:00:00.000Z',
  paused: false,
  access: 'read',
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
  updatedAt: hoursAgo(hours),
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
  feed: [
    {
      kind: 'message',
      seq: 1,
      at: hoursAgo(75.1),
      author: 'user',
      text: 'Look at the payment errors every morning.\nTell me only about a new cause.',
      fileNames: ['payment-services.csv'],
    },
    {
      kind: 'entry',
      id: 'e1',
      at: hoursAgo(75),
      text: 'Started watching.',
      status: 'in_progress',
      links: [],
    },
    {
      kind: 'run',
      id: 'r1',
      at: hoursAgo(51),
      refusal: 'agent_unavailable',
    },
    { kind: 'run', id: 'r2', at: hoursAgo(28.1), refusal: null },
    {
      kind: 'entry',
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
      kind: 'entry',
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
      kind: 'message',
      seq: 12,
      at: hoursAgo(2.9),
      author: 'user',
      text: 'What was the cause on Monday?',
      fileNames: [],
    },
    {
      kind: 'message',
      seq: 15,
      at: hoursAgo(2.8),
      author: 'assistant',
      text: LONG_ANSWER,
      fileNames: [],
    },
  ],
  ...overrides,
});
