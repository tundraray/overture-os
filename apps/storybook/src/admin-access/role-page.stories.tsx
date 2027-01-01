import preview from '#.storybook/preview';

import { adminRecordPath, adminRecordTabPath } from '@overture-os/client';

import { RolePage } from '@/features/admin/roles/role-page';
import { WebShell } from '../environments';
import { signedIn } from '../handlers';

import {
  EVERYONE_ID,
  rolePageHandlers,
  sre,
  SRE_ID,
  SUPER_ADMIN_ID,
} from './data';

const meta = preview.meta({
  title: 'Blocks/Admin users and roles/Role page',
  component: RolePage,
  args: { id: SRE_ID },
  render: () => <WebShell path={adminRecordPath('roles', SRE_ID)} />,
  parameters: {
    layout: 'fullscreen',
    docs: {
      description: {
        component:
          'One role: the tabs "Tools", "Models", "Permissions" and "Members", and a menu to rename, copy or delete it. "Super administrator" has no menu and no levels to set, only what it gets; "All users" can only be copied, warns that its levels apply to everyone and never has permissions. Deleting a role and giving it the admin permission are confirmed; the other permissions save at once.',
      },
    },
  },
  beforeEach: ({ msw }) => {
    msw.use(signedIn({ isAdmin: true }), ...rolePageHandlers());
  },
});

export const Tools = meta.story({});

export const Models = meta.story({
  tags: ['!autodocs'],
  render: () => (
    <WebShell path={adminRecordTabPath('roles', SRE_ID, 'models')} />
  ),
});

export const Permissions = meta.story({
  tags: ['!autodocs'],
  render: () => (
    <WebShell path={adminRecordTabPath('roles', SRE_ID, 'rights')} />
  ),
});

export const Members = meta.story({
  tags: ['!autodocs'],
  render: () => (
    <WebShell path={adminRecordTabPath('roles', SRE_ID, 'members')} />
  ),
});

export const NoMembers = meta.story({
  tags: ['!autodocs'],
  render: () => (
    <WebShell path={adminRecordTabPath('roles', SRE_ID, 'members')} />
  ),
  beforeEach: ({ msw }) => {
    msw.use(...rolePageHandlers(sre({ members: [] })));
  },
});

export const SuperAdministrator = meta.story({
  tags: ['!autodocs'],
  render: () => <WebShell path={adminRecordPath('roles', SUPER_ADMIN_ID)} />,
  beforeEach: ({ msw }) => {
    msw.use(
      ...rolePageHandlers(
        sre({
          id: SUPER_ADMIN_ID,
          name: 'Super administrator',
          builtinKind: 'super_admin',
          isAdmin: true,
        }),
      ),
    );
  },
});

export const AllUsers = meta.story({
  tags: ['!autodocs'],
  render: () => <WebShell path={adminRecordPath('roles', EVERYONE_ID)} />,
  beforeEach: ({ msw }) => {
    msw.use(
      ...rolePageHandlers(
        sre({
          id: EVERYONE_ID,
          name: 'All users',
          builtinKind: 'everyone',
          memberCount: null,
          members: [],
          trainOwn: false,
        }),
      ),
    );
  },
});

export const Narrow = meta.story({
  tags: ['!autodocs'],
  globals: { viewport: { value: 'mobile2' } },
});
