import preview from '#.storybook/preview';
import { http, HttpResponse } from 'msw';

import { adminNewPath } from '@overture-os/client';

import { RegisterServerForm } from '@/features/admin/servers/register-server-form';
import { apiError } from '@/test/api-error';
import { WebShell } from '../environments';
import { signedIn } from '../handlers';
import { startingWith, text } from '../testing/play';

const meta = preview.meta({
  title: 'Blocks/Admin servers/Register server form',
  component: RegisterServerForm,
  render: () => <WebShell path={adminNewPath('servers')} />,
  parameters: {
    layout: 'fullscreen',
    docs: {
      description: {
        component:
          'Registers an MCP server with one of three ways to give credentials, each explained under its radio. Credentials typed for one way are dropped on a switch to another. For personal OAuth the redirect address appears once the name is valid. A shared or personal token is checked before the server is kept.',
      },
    },
  },
  beforeEach: ({ msw }) => {
    msw.use(
      signedIn({ isAdmin: true }),
      http.get('/api/admin/mcp-servers/:name/callback-url', () =>
        HttpResponse.json({
          url: 'https://overture-os.corp.example/api/mcp/oauth/callback/jira',
        }),
      ),
    );
  },
});

export const SharedAccount = meta.story({});

export const PersonalOAuth = meta.story({
  tags: ['!autodocs'],
  play: async ({ canvas, userEvent }) => {
    await userEvent.type(
      await canvas.findByRole(
        'textbox',
        { name: text('admin.servers.registration.name') },
        { timeout: 5000 },
      ),
      'jira',
    );

    await userEvent.click(
      canvas.getByRole('radio', {
        name: startingWith(text('admin.servers.mode.oauth')),
      }),
    );
  },
});

export const PersonalToken = meta.story({
  tags: ['!autodocs'],
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(
      await canvas.findByRole(
        'radio',
        { name: startingWith(text('admin.servers.mode.token')) },
        { timeout: 5000 },
      ),
    );
  },
});

export const Invalid = meta.story({
  tags: ['!autodocs'],
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(
      await canvas.findByRole(
        'button',
        { name: text('admin.servers.registration.submit') },
        { timeout: 5000 },
      ),
    );
  },
});

export const NameTaken = meta.story({
  tags: ['!autodocs'],
  beforeEach: ({ msw }) => {
    msw.use(
      http.post('/api/admin/mcp-servers', () =>
        apiError(409, 'MCP_SERVER_NAME_TAKEN', 'Name taken'),
      ),
    );
  },
  play: async ({ canvas, userEvent }) => {
    await userEvent.type(
      await canvas.findByRole(
        'textbox',
        { name: text('admin.servers.registration.name') },
        { timeout: 5000 },
      ),
      'jira',
    );

    await userEvent.type(
      canvas.getByRole('textbox', {
        name: text('admin.servers.registration.url'),
      }),
      'https://jira.example/mcp',
    );

    await userEvent.type(
      canvas.getByLabelText(text('admin.servers.sharedToken')),
      'secret-token',
    );

    await userEvent.click(
      canvas.getByRole('button', {
        name: text('admin.servers.registration.submit'),
      }),
    );
  },
});

export const Narrow = meta.story({
  tags: ['!autodocs'],
  globals: { viewport: { value: 'mobile2' } },
});
