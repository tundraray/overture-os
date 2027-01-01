import preview from '#.storybook/preview';
import { http, HttpResponse } from 'msw';
import { screen } from 'storybook/test';

import { adminApi } from '@/features/admin/admin-api';
import { CatalogSection } from '@/features/admin/models/catalog-section';
import { useResource } from '@/hooks/use-resource';
import { ShellServicesProvider } from '@ui/testing/shell-services';
import { text } from '../testing/play';

import {
  CATALOG,
  catalogHandler,
  defaultsHandler,
  failsToLoad,
  neverLoads,
  providersHandler,
} from './data';

/** The catalog with the reads the "Models" screen hands it. */
function Catalog() {
  const catalog = useResource(adminApi.models.list, 'story:catalog');

  const providers = useResource(
    adminApi.modelProviders.list,
    'story:providers',
  );

  const defaults = useResource(adminApi.modelDefaults.get, 'story:defaults');

  return (
    <CatalogSection
      catalog={catalog}
      providers={providers.data}
      defaults={defaults.data}
      reloadAll={() => {
        catalog.reload();
        providers.reload();
        defaults.reload();
      }}
    />
  );
}

const meta = preview.meta({
  title: 'Blocks/Admin models/Catalog section',
  component: Catalog,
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
        component: `The models users and agents may run on, with their prices.

- "Main" and "On" save at once, without a "Save" button. Turning off a default model asks first and names what stops working.
- "Add model" stays focusable without a provider and says "Add a provider first".
- Removal is in the row's "⋯" and always asks. After it the row is gone and focus goes to the page title.
- A new price applies to later calls only: past costs are not recalculated.
- The first column stays in place while a narrow screen scrolls the table sideways; a long model name wraps.`,
      },
    },
  },
  beforeEach: ({ msw }) => {
    msw.use(defaultsHandler, providersHandler, catalogHandler);
  },
});

export const Filled = meta.story();

export const TurnOffDefault = meta.story({
  tags: ['!autodocs'],
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(
      await canvas.findByRole('switch', {
        name: text('admin.models.catalog.enabledSwitch', {
          model: 'Claude Haiku 4.5',
        }),
      }),
    );

    await screen.findByRole('alertdialog');
  },
});

export const Remove = meta.story({
  tags: ['!autodocs'],
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(
      await canvas.findByRole('button', { name: /BGE M3/ }),
    );

    await userEvent.click(
      await screen.findByRole('menuitem', {
        name: text('admin.models.catalog.remove'),
      }),
    );

    await screen.findByRole('alertdialog');
  },
});

export const Empty = meta.story({
  tags: ['!autodocs'],
  beforeEach: ({ msw }) => {
    msw.use(http.get('/api/admin/models', () => HttpResponse.json([])));
  },
});

export const EmptyWithoutProviders = meta.story({
  tags: ['!autodocs'],
  beforeEach: ({ msw }) => {
    msw.use(
      http.get('/api/admin/models', () => HttpResponse.json([])),
      http.get('/api/admin/model-providers', () => HttpResponse.json([])),
    );
  },
});

export const Loading = meta.story({
  tags: ['!autodocs'],
  ...neverLoads('/api/admin/models'),
});

export const LoadFailed = meta.story({
  tags: ['!autodocs'],
  ...failsToLoad('/api/admin/models'),
});

export const LongName = meta.story({
  tags: ['!autodocs'],
  beforeEach: ({ msw }) => {
    msw.use(
      http.get('/api/admin/models', () =>
        HttpResponse.json([
          {
            ...CATALOG[0],
            name: 'Claude Haiku 4.5 through the shared corporate gateway of the Frankfurt region',
          },
        ]),
      ),
    );
  },
});

export const Narrow = meta.story({
  tags: ['!autodocs'],
  globals: { viewport: { value: 'mobile2' } },
});
