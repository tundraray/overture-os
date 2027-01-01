import preview from '#.storybook/preview';
import { http } from 'msw';
import { useState } from 'react';
import { screen } from 'storybook/test';

import { RoleNameDialog } from '@/features/admin/roles/role-name-dialog';
import { apiError } from '@/test/api-error';
import { Button } from '@ui/elements/button';
import { ShellServicesProvider } from '@ui/testing/shell-services';
import { text } from '../testing/play';

import { rolesHandler, SRE_ID } from './data';

const ROLE = { id: SRE_ID, name: 'SRE' };

function Demo({ mode }: { mode: 'create' | 'copy' | 'rename' }) {
  const [open, setOpen] = useState(true);
  return (
    <>
      <Button variant="outline" onClick={() => setOpen(true)}>
        {mode === 'rename' ? 'Rename' : 'Create role'}
      </Button>
      {mode === 'rename' ? (
        <RoleNameDialog
          open={open}
          onOpenChange={setOpen}
          role={ROLE}
          onRenamed={() => undefined}
        />
      ) : (
        <RoleNameDialog
          open={open}
          onOpenChange={setOpen}
          copyOf={mode === 'copy' ? ROLE : undefined}
        />
      )}
    </>
  );
}

const meta = preview.meta({
  title: 'Blocks/Admin users and roles/Role name dialog',
  component: Demo,
  args: { mode: 'create' },
  decorators: [
    (Story) => (
      <ShellServicesProvider>
        <Story />
      </ShellServicesProvider>
    ),
  ],
  parameters: {
    docs: {
      story: { inline: false, height: '560px' },
      description: {
        component:
          'Names a new role, a copy of a role or renames one. A new role may copy the levels and model permissions of any role but "Super administrator", never its users or permissions. After creating, the new role\'s page opens; after renaming, focus returns to what opened the dialog.',
      },
    },
  },
  beforeEach: ({ msw }) => {
    msw.use(rolesHandler);
  },
});

export const Create = meta.story();

export const Copy = meta.story({
  tags: ['!autodocs'],
  args: { mode: 'copy' },
});

export const Rename = meta.story({
  tags: ['!autodocs'],
  args: { mode: 'rename' },
});

export const NameTaken = meta.story({
  tags: ['!autodocs'],
  args: { mode: 'rename' },
  beforeEach: ({ msw }) => {
    msw.use(
      http.patch('/api/admin/roles/:id', () =>
        apiError(409, 'ROLE_NAME_TAKEN', 'Name taken'),
      ),
    );
  },
  play: async ({ userEvent }) => {
    await userEvent.click(
      await screen.findByRole('button', { name: text('admin.roles.save') }),
    );
  },
});

export const Narrow = meta.story({
  tags: ['!autodocs'],
  args: { mode: 'copy' },
  globals: { viewport: { value: 'mobile2' } },
});
