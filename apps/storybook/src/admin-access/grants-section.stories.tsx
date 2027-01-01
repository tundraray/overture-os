import preview from '#.storybook/preview';
import { delay, http, HttpResponse } from 'msw';

import { GrantsSection } from '@/features/admin/grants/grants-section';
import { apiError } from '@/test/api-error';
import { ShellServicesProvider } from '@ui/testing/shell-services';

import { CATALOG, GRANTS, PERSONAL_GRANTS, SRE_ID } from './data';

const meta = preview.meta({
  title: 'Blocks/Admin users and roles/Grants section',
  component: GrantsSection,
  args: { holder: { kind: 'role', id: SRE_ID } },
  decorators: [
    (Story) => (
      <ShellServicesProvider>
        <Story />
      </ShellServicesProvider>
    ),
  ],
  parameters: {
    docs: {
      description: {
        component:
          'The models a role or a user is allowed, each with its monthly quota; a user can also be denied a model. "Remove" acts at once, with no confirmation, because the same dialog gives the permission back. A refusal stands under its row.',
      },
    },
  },
  beforeEach: ({ msw }) => {
    msw.use(
      http.get('/api/admin/grants', () => HttpResponse.json(GRANTS)),
      http.get('/api/admin/models', () => HttpResponse.json(CATALOG)),
    );
  },
});

export const OfRole = meta.story({});

export const OfUser = meta.story({
  tags: ['!autodocs'],
  args: { holder: { kind: 'user', id: SRE_ID } },
  beforeEach: ({ msw }) => {
    msw.use(
      http.get('/api/admin/grants', () => HttpResponse.json(PERSONAL_GRANTS)),
    );
  },
});

export const Empty = meta.story({
  tags: ['!autodocs'],
  beforeEach: ({ msw }) => {
    msw.use(http.get('/api/admin/grants', () => HttpResponse.json([])));
  },
});

export const Loading = meta.story({
  tags: ['!autodocs'],
  beforeEach: ({ msw }) => {
    msw.use(http.get('/api/admin/grants', () => delay('infinite')));
  },
});

export const LoadFailed = meta.story({
  tags: ['!autodocs'],
  beforeEach: ({ msw }) => {
    msw.use(
      http.get('/api/admin/grants', () =>
        apiError(500, 'INTERNAL', 'Internal error'),
      ),
    );
  },
});

export const Narrow = meta.story({
  tags: ['!autodocs'],
  globals: { viewport: { value: 'mobile2' } },
});
