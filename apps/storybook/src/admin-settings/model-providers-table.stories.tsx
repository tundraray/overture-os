import type { StoryContext } from '@storybook/nextjs-vite';
import preview from '#.storybook/preview';
import { delay, http, HttpResponse } from 'msw';
import { screen } from 'storybook/test';

import type { ModelProviderCheck } from '@overture-os/contracts';

import { adminApi } from '@/features/admin/admin-api';
import { ModelProvidersTable } from '@/features/admin/models/model-providers-table';
import { useResource } from '@/hooks/use-resource';
import { apiError } from '@/test/api-error';
import { ShellServicesProvider } from '@ui/testing/shell-services';
import { text } from '../testing/play';

import { catalogHandler, defaultsHandler, providersHandler } from './data';

/** The providers with the reads the "Models" screen hands them. */
function Providers() {
  const providers = useResource(
    adminApi.modelProviders.list,
    'story:providers',
  );

  const catalog = useResource(adminApi.models.list, 'story:catalog');
  const defaults = useResource(adminApi.modelDefaults.get, 'story:defaults');

  return (
    <ModelProvidersTable
      providers={providers}
      defaults={defaults.data}
      catalog={catalog.data}
      reloadAll={providers.reload}
    />
  );
}

/** Opens the "⋯" of a provider and picks an item of it. */
const choose = async (
  { canvas, userEvent }: StoryContext,
  provider: string,
  item: string,
) => {
  await userEvent.click(
    await canvas.findByRole('button', {
      name: text('admin.table.menu', { record: provider }),
    }),
  );

  await userEvent.click(await screen.findByRole('menuitem', { name: item }));
};

const checkAnswers = (check: ModelProviderCheck) =>
  http.post('/api/admin/model-providers/:name/check', () =>
    HttpResponse.json(check),
  );

const meta = preview.meta({
  title: 'Blocks/Admin models/Model providers table',
  component: Providers,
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
        component: `The services models come from. The key is write-only: the table shows its last four characters.

- "Load models" is the row's own button; "Edit", "Check connection" and "Delete" are in "⋯".
- The result of a check stays under its row while the page is open; a repeated check replaces it. Its start and outcome are announced politely. The provider's own words are shown as they are.
- Turning off the provider of a default model asks first and names what stops working.
- A provider with models in the catalog cannot be deleted: the dialog says how many and offers "Got it" only.`,
      },
    },
  },
  beforeEach: ({ msw }) => {
    msw.use(defaultsHandler, providersHandler, catalogHandler);
  },
});

export const Filled = meta.story();

export const CheckWorks = meta.story({
  tags: ['!autodocs'],
  beforeEach: ({ msw }) => {
    msw.use(checkAnswers({ result: 'works', message: null }));
  },
  play: async (context) => {
    await choose(context, 'anthropic', text('admin.models.providers.check'));
  },
});

export const CheckFailed = meta.story({
  tags: ['!autodocs'],
  beforeEach: ({ msw }) => {
    msw.use(
      checkAnswers({
        result: 'key_rejected',
        message: '401 invalid x-api-key',
      }),
    );
  },
  play: async (context) => {
    await choose(context, 'anthropic', text('admin.models.providers.check'));
  },
});

export const Checking = meta.story({
  tags: ['!autodocs'],
  beforeEach: ({ msw }) => {
    msw.use(
      http.post('/api/admin/model-providers/:name/check', () =>
        delay('infinite'),
      ),
    );
  },
  play: async (context) => {
    await choose(context, 'gateway', text('admin.models.providers.check'));
  },
});

export const TurnOffDefault = meta.story({
  tags: ['!autodocs'],
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(
      await canvas.findByRole('switch', {
        name: text('admin.models.providers.enabledSwitch', {
          name: 'anthropic',
        }),
      }),
    );

    await screen.findByRole('alertdialog');
  },
});

export const CannotDelete = meta.story({
  tags: ['!autodocs'],
  play: async (context) => {
    await choose(context, 'anthropic', text('admin.models.providers.remove'));
  },
});

export const Delete = meta.story({
  tags: ['!autodocs'],
  play: async (context) => {
    await choose(context, 'google', text('admin.models.providers.remove'));
  },
});

export const Empty = meta.story({
  tags: ['!autodocs'],
  beforeEach: ({ msw }) => {
    msw.use(
      http.get('/api/admin/model-providers', () => HttpResponse.json([])),
    );
  },
});

export const Loading = meta.story({
  tags: ['!autodocs'],
  beforeEach: ({ msw }) => {
    msw.use(http.get('/api/admin/model-providers', () => delay('infinite')));
  },
});

export const LoadFailed = meta.story({
  tags: ['!autodocs'],
  beforeEach: ({ msw }) => {
    msw.use(
      http.get('/api/admin/model-providers', () =>
        apiError(500, 'INTERNAL', 'Internal error'),
      ),
    );
  },
});

export const Narrow = meta.story({
  tags: ['!autodocs'],
  globals: { viewport: { value: 'mobile2' } },
});
