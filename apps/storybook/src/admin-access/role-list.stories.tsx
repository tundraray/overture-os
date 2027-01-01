import preview from '#.storybook/preview';
import { delay, http } from 'msw';

import { adminPath } from '@overture-os/client';

import { RoleList } from '@/features/admin/roles/role-list';
import { apiError } from '@/test/api-error';
import { WebShell } from '../environments';
import { signedIn } from '../handlers';
import { text } from '../testing/play';

import { rolesHandler } from './data';

const meta = preview.meta({
  title: 'Blocks/Admin users and roles/Role list',
  component: RoleList,
  render: () => <WebShell path={adminPath('roles')} />,
  parameters: {
    layout: 'fullscreen',
    docs: {
      description: {
        component:
          'The roles: the two built-in ones first, then the rest by name, with search. There is no empty state, because the built-in roles always exist. "Create role" opens the name dialog.',
      },
    },
  },
  beforeEach: ({ msw }) => {
    msw.use(signedIn({ isAdmin: true }), rolesHandler);
  },
});

export const Filled = meta.story({});

export const NoMatches = meta.story({
  tags: ['!autodocs'],
  play: async ({ canvas, userEvent }) => {
    await userEvent.type(
      await canvas.findByRole(
        'searchbox',
        { name: text('admin.roles.search') },
        { timeout: 5000 },
      ),
      'finance',
    );
  },
});

export const Loading = meta.story({
  tags: ['!autodocs'],
  beforeEach: ({ msw }) => {
    msw.use(http.get('/api/admin/roles', () => delay('infinite')));
  },
});

export const LoadFailed = meta.story({
  tags: ['!autodocs'],
  beforeEach: ({ msw }) => {
    msw.use(
      http.get('/api/admin/roles', () =>
        apiError(500, 'INTERNAL', 'Internal error'),
      ),
    );
  },
});

export const Narrow = meta.story({
  tags: ['!autodocs'],
  globals: { viewport: { value: 'mobile2' } },
});
