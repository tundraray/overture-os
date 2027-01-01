import preview from '#.storybook/preview';
import { delay, http, HttpResponse } from 'msw';

import { adminPath } from '@overture-os/client';

import { AdminSidebarNav } from '@/features/admin/admin-sidebar-nav';
import { WebShell } from '../environments';
import { signedIn } from '../handlers';
import { startingWith, text } from '../testing/play';

import { rolesHandler, userListHandler } from './data';

const meta = preview.meta({
  title: 'Blocks/Admin panel/Admin sidebar nav',
  component: AdminSidebarNav,
  args: { loading: false, backRef: null, onMobilePick: () => undefined },
  render: () => <WebShell path={adminPath('roles')} />,
  parameters: {
    layout: 'fullscreen',
    docs: {
      story: { inline: false, height: '560px' },
      description: {
        component:
          'Stands in the sidebar in place of "New chat", the sections and the history while an address of the panel is open: "Back to chat" first, then the sections. The open section is marked for a screen reader as the current page. On a narrow screen a pick closes the sidebar.',
      },
    },
  },
  beforeEach: ({ msw }) => {
    msw.use(signedIn({ isAdmin: true }), rolesHandler, userListHandler);
  },
});

export const SectionOpen = meta.story();

export const CheckingRight = meta.story({
  tags: ['!autodocs'],
  beforeEach: ({ msw }) => {
    msw.use(http.get('/api/auth/me', () => delay('infinite')));
  },
});

export const Narrow = meta.story({
  tags: ['!autodocs'],
  globals: { viewport: { value: 'mobile2' } },
  beforeEach: ({ msw }) => {
    msw.use(http.get('/api/admin/roles', () => HttpResponse.json([])));
  },
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(
      await canvas.findByRole(
        'button',
        { name: startingWith(text('shell.header.menu')) },
        { timeout: 5000 },
      ),
    );
  },
});
