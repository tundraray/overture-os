import preview from '#.storybook/preview';
import { delay, http } from 'msw';

import { adminRecordPath } from '@overture-os/client';

import { RecordPage } from '@/features/admin/record-page';
import { apiError } from '@/test/api-error';
import { WebShell } from '../environments';
import { signedIn } from '../handlers';

import { rolePageHandlers, SRE_ID } from './data';

const meta = preview.meta({
  title: 'Blocks/Admin panel/Record page',
  component: RecordPage,
  args: {
    section: 'roles',
    record: {
      status: 'loading',
      data: undefined,
      error: null,
      reload: () => undefined,
    },
    loadFailed: "Couldn't load the role",
    children: () => null,
  },
  render: () => <WebShell path={adminRecordPath('roles', SRE_ID)} />,
  parameters: {
    layout: 'fullscreen',
    docs: {
      story: { inline: false, height: '560px' },
      description: {
        component:
          'The frame of a page about one record of the panel. Until the record is read the page is titled by its section, not by the record; a missing record, or one removed while the page was open, is "Record not found"; a failed read offers "Retry".',
      },
    },
  },
  beforeEach: ({ msw }) => {
    msw.use(signedIn({ isAdmin: true }), ...rolePageHandlers());
  },
});

export const Loading = meta.story({
  beforeEach: ({ msw }) => {
    msw.use(http.get('/api/admin/roles/:id', () => delay('infinite')));
  },
});

export const NotFound = meta.story({
  tags: ['!autodocs'],
  beforeEach: ({ msw }) => {
    msw.use(
      http.get('/api/admin/roles/:id', () =>
        apiError(404, 'ROLE_NOT_FOUND', 'Role not found'),
      ),
    );
  },
});

export const LoadFailed = meta.story({
  tags: ['!autodocs'],
  beforeEach: ({ msw }) => {
    msw.use(
      http.get('/api/admin/roles/:id', () =>
        apiError(500, 'INTERNAL', 'Internal error'),
      ),
    );
  },
});
