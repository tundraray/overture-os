import preview from '#.storybook/preview';
import { delay, http } from 'msw';

import { adminPath } from '@overture-os/client';

import { AdminGate } from '@/features/admin/admin-gate';
import { WebShell } from '../environments';
import { signedIn } from '../handlers';

const meta = preview.meta({
  title: 'Blocks/Admin panel/Admin gate',
  component: AdminGate,
  args: { route: { kind: 'admin', section: 'roles', page: { kind: 'list' } } },
  render: () => <WebShell path={adminPath('roles')} />,
  parameters: {
    layout: 'fullscreen',
    docs: {
      story: { inline: false, height: '560px' },
      description: {
        component:
          'Decides whether the panel is shown. Until the right is known the main area holds the loading table of the section and the browser tab names the panel only, so a refused user never sees the title of a section or of a record. No section reads `/api/admin/…` before the right is known.',
      },
    },
  },
});

export const NoRight = meta.story({
  beforeEach: ({ msw }) => {
    msw.use(signedIn({ isAdmin: false }));
  },
});

export const CheckingRight = meta.story({
  tags: ['!autodocs'],
  beforeEach: ({ msw }) => {
    msw.use(http.get('/api/auth/me', () => delay('infinite')));
  },
});
