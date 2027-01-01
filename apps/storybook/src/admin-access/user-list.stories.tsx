import preview from '#.storybook/preview';
import { delay, http, HttpResponse } from 'msw';

import { fixtureId } from '@overture-os/contracts/testing';

import { UserList } from '@/features/admin/users/user-list';
import { apiError } from '@/test/api-error';
import { adminUserPage, adminUserSummary } from '@/test/fixtures';
import { WebShell } from '../environments';
import { signedIn } from '../handlers';

import { USERS } from './data';

const meta = preview.meta({
  title: 'Blocks/Admin users and roles/User list',
  component: UserList,
  render: () => <WebShell path="/admin/users" />,
  parameters: {
    layout: 'fullscreen',
    docs: {
      description: {
        component:
          'Everyone who can sign in, fifty a page with "Show more", searched by name, login and email a moment after typing stops. A local account is marked and shows its login before the email. A name opens the user; "Create account" opens the dialog. There is no empty state: the administrator reading the list is in it.',
      },
    },
  },
  beforeEach: ({ msw }) => {
    msw.use(signedIn({ isAdmin: true }));
  },
});

export const Filled = meta.story({
  beforeEach: ({ msw }) => {
    msw.use(
      http.get('/api/admin/users', () =>
        HttpResponse.json(adminUserPage(USERS)),
      ),
    );
  },
});

export const NoMatches = meta.story({
  tags: ['!autodocs'],
  beforeEach: ({ msw }) => {
    msw.use(
      http.get('/api/admin/users', () => HttpResponse.json(adminUserPage([]))),
    );
  },
});

export const Loading = meta.story({
  tags: ['!autodocs'],
  beforeEach: ({ msw }) => {
    msw.use(http.get('/api/admin/users', () => delay('infinite')));
  },
});

export const LoadFailed = meta.story({
  tags: ['!autodocs'],
  beforeEach: ({ msw }) => {
    msw.use(
      http.get('/api/admin/users', () =>
        apiError(500, 'INTERNAL', 'Internal error'),
      ),
    );
  },
});

export const MorePages = meta.story({
  tags: ['!autodocs'],
  beforeEach: ({ msw }) => {
    msw.use(
      http.get('/api/admin/users', () =>
        HttpResponse.json(adminUserPage(USERS, 'next')),
      ),
    );
  },
});

export const LongText = meta.story({
  tags: ['!autodocs'],
  beforeEach: ({ msw }) => {
    msw.use(
      http.get('/api/admin/users', () =>
        HttpResponse.json(
          adminUserPage([
            adminUserSummary({
              id: fixtureId(4),
              name: 'Alexandra Maria Konstantinopolskaya-Worthington of the platform team',
              login: 'alexandra.konstantinopolskaya',
              email:
                'alexandra.konstantinopolskaya-worthington@platform.corp.example',
              roles: [
                { id: fixtureId(100), name: 'Site reliability engineering' },
                { id: fixtureId(103), name: 'Sales and partner programmes' },
                { id: fixtureId(104), name: 'Security review board' },
              ],
            }),
          ]),
        ),
      ),
    );
  },
});

export const Narrow = meta.story({
  tags: ['!autodocs'],
  globals: { viewport: { value: 'mobile2' } },
  beforeEach: ({ msw }) => {
    msw.use(
      http.get('/api/admin/users', () =>
        HttpResponse.json(adminUserPage(USERS)),
      ),
    );
  },
});
