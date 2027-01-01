import preview from '#.storybook/preview';
import { delay, http } from 'msw';
import { screen } from 'storybook/test';

import { ModelsScreen } from '@/features/admin/models/models-screen';
import { apiError } from '@/test/api-error';
import { WebShell } from '../environments';
import { signedIn } from '../handlers';
import { text } from '../testing/play';

import { catalogHandler, defaultsHandler, providersHandler } from './data';

const meta = preview.meta({
  title: 'Blocks/Admin models/Models screen',
  component: ModelsScreen,
  render: () => <WebShell path="/admin/models" />,
  parameters: {
    layout: 'fullscreen',
    docs: {
      description: {
        component: `"Models" of the panel: default models, providers, the model catalog and the size of conversation files, one block under another.

- A change in one of the first three blocks reads all three again. The file block reads and saves on its own.
- "Make default" in the notice of an added model moves focus to the default field of its purpose.
- A removed model or provider takes its row away; focus goes to the page title.`,
      },
    },
  },
  beforeEach: ({ msw }) => {
    msw.use(
      signedIn({ isAdmin: true }),
      defaultsHandler,
      providersHandler,
      catalogHandler,
    );
  },
});

/** The screen loads lazily inside the shell: wait for its last block. */
const shown = async () => {
  await screen.findByRole(
    'heading',
    { name: text('admin.models.files.title') },
    { timeout: 10_000 },
  );
};

export const Filled = meta.story({ play: shown });

export const Loading = meta.story({
  tags: ['!autodocs'],
  beforeEach: ({ msw }) => {
    msw.use(
      http.get('/api/admin/model-defaults', () => delay('infinite')),
      http.get('/api/admin/model-providers', () => delay('infinite')),
      http.get('/api/admin/models', () => delay('infinite')),
      http.get('/api/admin/files', () => delay('infinite')),
    );
  },
});

export const LoadFailed = meta.story({
  tags: ['!autodocs'],
  beforeEach: ({ msw }) => {
    const failed = () => apiError(500, 'INTERNAL', 'Internal error');

    msw.use(
      http.get('/api/admin/model-defaults', failed),
      http.get('/api/admin/model-providers', failed),
      http.get('/api/admin/models', failed),
      http.get('/api/admin/files', failed),
    );
  },
});

export const Narrow = meta.story({
  tags: ['!autodocs'],
  globals: { viewport: { value: 'mobile2' } },
  play: shown,
});
