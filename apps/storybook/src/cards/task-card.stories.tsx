import preview from '#.storybook/preview';
import { delay, http, HttpResponse } from 'msw';

import {
  TASK_ACCESS_DROPPED_LINE,
  TASK_DONE_LINE,
  type TrackerTaskView,
} from '@overture-os/contracts';
import { conversationView } from '@overture-os/contracts/testing';

import { apiError } from '@/test/api-error';
import { Conversation } from '../environments';
import { reads } from '../handlers';
import { toolCall, turnOf } from '../testing/turns';

const TITLE = 'Morning summary of the checkout errors';

const TASK: TrackerTaskView = {
  id: 'task-1',
  title: TITLE,
  state: 'scheduled',
  when: {
    rule: { kind: 'weekdays', days: [1, 2, 3, 4, 5], time: '09:00' },
    timeZone: 'Asia/Tokyo',
    endDate: null,
  },
  nextRunAt: '2030-11-28T00:00:00.000Z',
  paused: false,
  agent: null,
  conversation: null,
  unread: false,
  lastRefusal: null,
  instruction: 'Sum up the errors of the checkout since yesterday.',
  newChatPerRun: false,
  access: 'read',
  lastRun: null,
};

const card = (result: string) =>
  conversationView({
    entries: turnOf([
      [
        toolCall('c1', 'manage_task', { action: 'create', title: TITLE }),
        { text: result },
      ],
    ]),
  });

const CREATED = card(`Task task-1: ${TITLE}\n${TASK_DONE_LINE.create}`);

const task = (overrides: Partial<TrackerTaskView> = {}) =>
  http.get('/api/tracker/tasks/:id', () =>
    HttpResponse.json({ ...TASK, ...overrides }),
  );

const meta = preview.meta({
  title: 'Blocks/Chat cards/Task card',
  component: Conversation,
  args: { threadId: 't1' },
  parameters: {
    layout: 'fullscreen',
    docs: {
      description: {
        component:
          'The card of a task the agent created, changed, paused or resumed: what the call did, then the task as it is now. Until the task is read, and when reading it fails, the card holds what the call says. The status shows only when it says more than the time row.',
      },
    },
  },
  ...reads(CREATED, task()),
});

export const Scheduled = meta.story();

export const Working = meta.story({
  tags: ['!autodocs'],
  ...reads(CREATED, task({ state: 'in_progress' })),
});

export const Paused = meta.story({
  tags: ['!autodocs'],
  ...reads(
    card(`Task task-1: ${TITLE}\n${TASK_DONE_LINE.pause}`),
    task({ state: 'paused', paused: true, nextRunAt: null }),
  ),
});

/** A task that ran once at its creation has no time row. */
export const Done = meta.story({
  tags: ['!autodocs'],
  ...reads(CREATED, task({ state: 'done', when: null, nextRunAt: null })),
});

/** The change took full access away: the line wraps. */
export const AccessDropped = meta.story({
  tags: ['!autodocs'],
  ...reads(
    card(
      `Task task-1: ${TITLE}\n${TASK_DONE_LINE.change}\n${TASK_ACCESS_DROPPED_LINE}`,
    ),
    task(),
  ),
});

export const NotReadYet = meta.story({
  tags: ['!autodocs'],
  ...reads(
    CREATED,
    http.get('/api/tracker/tasks/:id', () => delay('infinite')),
  ),
});

export const Deleted = meta.story({
  tags: ['!autodocs'],
  ...reads(
    CREATED,
    http.get('/api/tracker/tasks/:id', () =>
      apiError(404, 'NOT_FOUND', 'Task not found'),
    ),
  ),
});

export const Narrow = meta.story({
  tags: ['!autodocs'],
  globals: { viewport: { value: 'mobile2' } },
});
