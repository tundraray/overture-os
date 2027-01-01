import preview from '#.storybook/preview';
import { delay, http, HttpResponse } from 'msw';

import { adminPath } from '@overture-os/client';

import { ServerList } from '@/features/admin/servers/server-list';
import { apiError } from '@/test/api-error';
import { WebShell } from '../environments';
import { signedIn } from '../handlers';

import { SERVER_LIST } from './data';

const meta = preview.meta({
  title: 'Blocks/Admin servers/Server list',
  component: ServerList,
  render: () => <WebShell path={adminPath('servers')} />,
  parameters: {
    layout: 'fullscreen',
    docs: {
      description: {
        component:
          'The registered MCP servers by name, each with how its credentials work and whether it serves agents, and under them the settings of large tool results. "Register server" opens the registration.',
      },
    },
  },
  beforeEach: ({ msw }) => {
    msw.use(
      signedIn({ isAdmin: true }),
      http.get('/api/admin/mcp-servers', () => HttpResponse.json(SERVER_LIST)),
    );
  },
});

export const Filled = meta.story({});

export const Empty = meta.story({
  tags: ['!autodocs'],
  beforeEach: ({ msw }) => {
    msw.use(http.get('/api/admin/mcp-servers', () => HttpResponse.json([])));
  },
});

export const Loading = meta.story({
  tags: ['!autodocs'],
  beforeEach: ({ msw }) => {
    msw.use(http.get('/api/admin/mcp-servers', () => delay('infinite')));
  },
});

export const LoadFailed = meta.story({
  tags: ['!autodocs'],
  beforeEach: ({ msw }) => {
    msw.use(
      http.get('/api/admin/mcp-servers', () =>
        apiError(500, 'INTERNAL', 'Internal error'),
      ),
    );
  },
});

export const Narrow = meta.story({
  tags: ['!autodocs'],
  globals: { viewport: { value: 'mobile2' } },
});
