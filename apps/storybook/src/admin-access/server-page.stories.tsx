import preview from '#.storybook/preview';
import { http } from 'msw';

import { adminRecordPath, adminRecordTabPath } from '@overture-os/client';

import { ServerPage } from '@/features/admin/servers/server-page';
import { apiError } from '@/test/api-error';
import { WebShell } from '../environments';
import { signedIn } from '../handlers';
import { text } from '../testing/play';

import { jira, serverPageHandlers } from './data';

const PATH = adminRecordPath('servers', 'jira');

const refuseRefresh = (status: number, code: string) =>
  http.post('/api/admin/mcp-servers/:name/tools/refresh', () =>
    apiError(status, code, code),
  );

const meta = preview.meta({
  title: 'Blocks/Admin servers/Server page',
  component: ServerPage,
  args: { name: 'jira' },
  render: () => <WebShell path={PATH} />,
  parameters: {
    layout: 'fullscreen',
    docs: {
      description: {
        component:
          'One MCP server: the switch, the address, the shared token, the note for agents, "Refresh list", "Delete" and the tabs "Tools" and "Access". Name, address and mode only read: to change them the server is deleted and registered again. A token that was saved is never sent back, the field only says it is set. A refused refresh stands above the tabs.',
      },
    },
  },
  beforeEach: ({ msw }) => {
    msw.use(signedIn({ isAdmin: true }), ...serverPageHandlers());
  },
});

export const SharedAccount = meta.story({});

export const Access = meta.story({
  tags: ['!autodocs'],
  render: () => (
    <WebShell path={adminRecordTabPath('servers', 'jira', 'access')} />
  ),
});

export const PersonalOAuthClient = meta.story({
  tags: ['!autodocs'],
  beforeEach: ({ msw }) => {
    msw.use(
      ...serverPageHandlers(
        jira({
          mode: 'oauth',
          sharedTokenSet: false,
          oauthClientId: 'Iv1.8a61f9b3a7aba766',
          oauthClientSecretSet: true,
        }),
      ),
    );
  },
});

export const Off = meta.story({
  tags: ['!autodocs'],
  beforeEach: ({ msw }) => {
    msw.use(...serverPageHandlers(jira({ status: 'disabled' })));
  },
});

export const WaitingForAdminAccount = meta.story({
  tags: ['!autodocs'],
  beforeEach: ({ msw }) => {
    msw.use(
      ...serverPageHandlers(
        jira({
          mode: 'oauth',
          sharedTokenSet: false,
          status: 'awaiting_admin_account',
          tools: [],
        }),
      ),
    );
  },
});

export const NoOwnToken = meta.story({
  tags: ['!autodocs'],
  beforeEach: ({ msw }) => {
    msw.use(
      ...serverPageHandlers(jira({ mode: 'token', sharedTokenSet: false })),
      refuseRefresh(409, 'MCP_ACCOUNT_REQUIRED'),
    );
  },
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(
      await canvas.findByRole(
        'button',
        { name: text('admin.servers.page.refresh') },
        { timeout: 5000 },
      ),
    );
  },
});

export const RefreshRefused = meta.story({
  tags: ['!autodocs'],
  beforeEach: ({ msw }) => {
    msw.use(refuseRefresh(500, 'INTERNAL'));
  },
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(
      await canvas.findByRole(
        'button',
        { name: text('admin.servers.page.refresh') },
        { timeout: 5000 },
      ),
    );
  },
});

export const Narrow = meta.story({
  tags: ['!autodocs'],
  globals: { viewport: { value: 'mobile2' } },
});
