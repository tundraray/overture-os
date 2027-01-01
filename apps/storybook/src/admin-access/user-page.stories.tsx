import preview from '#.storybook/preview';
import { delay, http, HttpResponse } from 'msw';

import { adminRecordPath, adminRecordTabPath } from '@overture-os/client';
import { fixtureId } from '@overture-os/contracts/testing';

import { UserPage } from '@/features/admin/users/user-page';
import { apiError } from '@/test/api-error';
import { WebShell } from '../environments';
import { signedIn } from '../handlers';
import { startingWith, text } from '../testing/play';

import { anna, USER_LEVELS_OF_ANNA, userPageHandlers } from './data';

const ID = fixtureId(1);
const TOOLS = adminRecordPath('users', ID);

const meta = preview.meta({
  title: 'Blocks/Admin users and roles/User page',
  component: UserPage,
  args: { id: ID },
  render: () => <WebShell path={TOOLS} />,
  parameters: {
    layout: 'fullscreen',
    docs: {
      description: {
        component:
          'One user: blocking, "Reset password" for a local account, and the tabs "Tools", "Models", "Permissions" and "Roles". Unsaved levels of "Tools" survive a switch of tabs. Blocking and giving the admin permission are confirmed; reactivating, removing the permission, assigning and removing a role act at once. A refusal stands as an alert at the control that was pressed. "All users" is listed first and is never offered or removed.',
      },
    },
  },
  beforeEach: ({ msw }) => {
    msw.use(signedIn({ isAdmin: true }), ...userPageHandlers());
  },
});

export const Tools = meta.story({});

export const Models = meta.story({
  tags: ['!autodocs'],
  render: () => <WebShell path={adminRecordTabPath('users', ID, 'models')} />,
});

export const Permissions = meta.story({
  tags: ['!autodocs'],
  render: () => <WebShell path={adminRecordTabPath('users', ID, 'rights')} />,
});

export const Roles = meta.story({
  tags: ['!autodocs'],
  render: () => <WebShell path={adminRecordTabPath('users', ID, 'roles')} />,
});

export const RoleRemovalRefused = meta.story({
  tags: ['!autodocs'],
  render: () => <WebShell path={adminRecordTabPath('users', ID, 'roles')} />,
  beforeEach: ({ msw }) => {
    msw.use(
      http.delete('/api/admin/users/:id/roles/:roleId', () =>
        apiError(500, 'INTERNAL', 'Internal error'),
      ),
    );
  },
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(
      await canvas.findByRole(
        'button',
        { name: startingWith(text('admin.users.page.removeRole')) },
        { timeout: 5000 },
      ),
    );
  },
});

export const SuspendedLocalAccount = meta.story({
  tags: ['!autodocs'],
  beforeEach: ({ msw }) => {
    msw.use(
      ...userPageHandlers(anna({ login: 'anna', status: 'disabled' }), {
        ...USER_LEVELS_OF_ANNA,
        servers: [],
      }),
    );
  },
});

export const SuperAdministrator = meta.story({
  tags: ['!autodocs'],
  beforeEach: ({ msw }) => {
    msw.use(
      http.get('/api/admin/users/:id/levels', () =>
        HttpResponse.json({ ...USER_LEVELS_OF_ANNA, superAdmin: true }),
      ),
    );
  },
});

export const ToolsLoading = meta.story({
  tags: ['!autodocs'],
  beforeEach: ({ msw }) => {
    msw.use(http.get('/api/admin/users/:id/levels', () => delay('infinite')));
  },
});

export const ToolsLoadFailed = meta.story({
  tags: ['!autodocs'],
  beforeEach: ({ msw }) => {
    msw.use(
      http.get('/api/admin/users/:id/levels', () =>
        apiError(500, 'INTERNAL', 'Internal error'),
      ),
    );
  },
});

export const Narrow = meta.story({
  tags: ['!autodocs'],
  globals: { viewport: { value: 'mobile2' } },
});
