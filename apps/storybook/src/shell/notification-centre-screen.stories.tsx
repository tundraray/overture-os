import preview from '#.storybook/preview';
import { delay, http, HttpResponse } from 'msw';

import { NotificationCentreScreen } from '@ui/features/notification-centre/notification-centre-screen';
import { WebShell } from '../environments';
import { uses } from '../handlers';

import { centre } from './data';

const meta = preview.meta({
  title: 'Blocks/App shell/Notification centre screen',
  component: NotificationCentreScreen,
  render: () => <WebShell path="/notifications" />,
  parameters: {
    layout: 'fullscreen',
    docs: {
      description: {
        component: `The conversations that need the user, from every place and the archive: waiting for a decision, with a new answer, failed.

- "Mark all as read" leaves the conversations that wait for a decision.
- A row's state is said in words, not only by its icon.
- When a row leaves, focus goes to its neighbour.`,
      },
    },
  },
  ...uses(centre()),
});

export const Filled = meta.story();

export const MorePages = meta.story({
  tags: ['!autodocs'],
  ...uses(centre({ nextCursor: 'next' })),
});

export const Empty = meta.story({
  tags: ['!autodocs'],
  ...uses(centre({ empty: true })),
});

export const Loading = meta.story({
  tags: ['!autodocs'],
  ...uses(http.get('/api/threads', () => delay('infinite'))),
});

export const LoadError = meta.story({
  tags: ['!autodocs'],
  ...uses(
    http.get('/api/threads', () => new HttpResponse(null, { status: 500 })),
  ),
});

export const NarrowScreen = meta.story({
  tags: ['!autodocs'],
  globals: { viewport: { value: 'mobile2' } },
});
