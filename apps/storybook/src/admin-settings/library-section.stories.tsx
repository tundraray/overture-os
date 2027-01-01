import preview from '#.storybook/preview';
import { delay, http, HttpResponse } from 'msw';
import { screen } from 'storybook/test';

import { LibrarySection } from '@/features/admin/library/library-section';
import { apiError } from '@/test/api-error';
import { WebShell } from '../environments';
import { signedIn } from '../handlers';
import { startingWith, text } from '../testing/play';

import { libraryHandlers, SYSTEM_RECORDS } from './library';

const system = '/api/admin/library/system';

const shown = async () => {
  await screen.findByRole(
    'link',
    { name: 'Incident triage' },
    { timeout: 10_000 },
  );
};

const meta = preview.meta({
  title: 'Blocks/Admin settings/Library section',
  component: LibrarySection,
  args: { page: { kind: 'list' } },
  render: () => <WebShell path="/admin/library" />,
  parameters: {
    layout: 'fullscreen',
    docs: {
      description: {
        component: `The records of the company: "System" with its settings under the table, and "Plugins".

- Each tab is an address: a reload and "Back" return it.
- A row is a link. A system record opens its page in the panel, a plugin opens its page in the library.
- "New record" offers an agent or a skill; a system deep agent is made in the administrator's chat.
- "System" is never empty: the built-in records are always there.
- Each settings block under the table has its own "Save".`,
      },
    },
  },
  beforeEach: ({ msw }) => {
    msw.use(signedIn({ isAdmin: true }), ...libraryHandlers);
  },
});

export const System = meta.story({ play: shown });

export const NewRecordMenu = meta.story({
  tags: ['!autodocs'],
  play: async ({ userEvent }) => {
    await shown();

    await userEvent.click(
      screen.getByRole('button', {
        name: startingWith(text('admin.library.newRecord')),
      }),
    );
  },
});

export const Plugins = meta.story({
  tags: ['!autodocs'],
  render: () => <WebShell path="/admin/library/plugins" />,
  play: async () => {
    await screen.findByRole('link', { name: 'On call' }, { timeout: 10_000 });
  },
});

export const NoPlugins = meta.story({
  tags: ['!autodocs'],
  render: () => <WebShell path="/admin/library/plugins" />,
  beforeEach: ({ msw }) => {
    msw.use(
      http.get(system, () =>
        HttpResponse.json(SYSTEM_RECORDS.filter((r) => r.kind !== 'plugin')),
      ),
    );
  },
  play: async () => {
    await screen.findByText(
      text('admin.library.pluginsEmpty'),
      {},
      { timeout: 10_000 },
    );
  },
});

export const Loading = meta.story({
  tags: ['!autodocs'],
  beforeEach: ({ msw }) => {
    msw.use(http.get(system, () => delay('infinite')));
  },
});

export const LoadFailed = meta.story({
  tags: ['!autodocs'],
  beforeEach: ({ msw }) => {
    msw.use(
      http.get(system, () => apiError(500, 'INTERNAL', 'Internal error')),
    );
  },
});

export const Narrow = meta.story({
  tags: ['!autodocs'],
  globals: { viewport: { value: 'mobile2' } },
  play: shown,
});
