import preview from '#.storybook/preview';
import { delay, http, HttpResponse } from 'msw';

import {
  JIRA_CONNECTION,
  SENTRY_CONNECTION,
} from '@overture-os/contracts/testing';

import { ConnectionsSection } from '@ui/features/account/connections-section';
import { uses } from '../handlers';

import { inSection } from './section-frame';

const connections = (rows: unknown[]) =>
  http.get('/api/mcp/connections', () => HttpResponse.json(rows));

const meta = preview.meta({
  title: 'Blocks/Account/Connections section',
  component: ConnectionsSection,
  decorators: [inSection],
  parameters: {
    docs: {
      description: {
        component: `The services agents reach with the user's own account. "Connect" opens the service's sign-in; a service with personal tokens opens a token field under its row, one at a time.

- Coming back from a sign-in moves focus to the row's first button and says "connected", or shows why it failed under the row.
- Disconnecting names the tasks that will stop working.`,
      },
    },
  },
  ...uses(connections([SENTRY_CONNECTION, JIRA_CONNECTION])),
});

export const Filled = meta.story();

export const Loading = meta.story({
  tags: ['!autodocs'],
  ...uses(http.get('/api/mcp/connections', () => delay('infinite'))),
});

export const Empty = meta.story({
  tags: ['!autodocs'],
  ...uses(connections([])),
});

export const LoadError = meta.story({
  tags: ['!autodocs'],
  ...uses(
    http.get(
      '/api/mcp/connections',
      () => new HttpResponse(null, { status: 500 }),
    ),
  ),
});
