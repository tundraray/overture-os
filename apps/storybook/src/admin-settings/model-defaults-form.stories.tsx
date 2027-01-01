import preview from '#.storybook/preview';
import { http, HttpResponse } from 'msw';

import { catalogModel } from '@overture-os/contracts/testing';

import { adminApi } from '@/features/admin/admin-api';
import { ModelDefaultsForm } from '@/features/admin/models/model-defaults-form';
import { useResource } from '@/hooks/use-resource';
import { modelDefaults } from '@/test/fixtures';
import { ShellServicesProvider } from '@ui/testing/shell-services';

import {
  catalogHandler,
  CHAT_MODEL,
  defaultsHandler,
  failsToLoad,
  neverLoads,
  providersHandler,
} from './data';

/** The form with the three reads the "Models" screen hands it. */
function Defaults() {
  const defaults = useResource(adminApi.modelDefaults.get, 'story:defaults');

  const providers = useResource(
    adminApi.modelProviders.list,
    'story:providers',
  );

  const catalog = useResource(adminApi.models.list, 'story:catalog');

  return (
    <ModelDefaultsForm
      defaults={defaults}
      providers={providers}
      catalog={catalog}
      reloadAll={defaults.reload}
    />
  );
}

const meta = preview.meta({
  title: 'Blocks/Admin models/Model defaults form',
  component: Defaults,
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
        component: `The chat model and the embedding model used when nothing else is chosen.

- A purpose without a model says under its field what does not work until one is chosen.
- A chosen model that stopped working stays in the field, with the reason and the consequence under it. The warning does not block "Save".
- With nothing to choose from, the field is disabled and says what to add.
- The form appears only when the defaults, the providers and the catalog are all read; "Retry" reads the failed ones again.
- A change in another block keeps a choice that is not saved yet.`,
      },
    },
  },
  beforeEach: ({ msw }) => {
    msw.use(defaultsHandler, providersHandler, catalogHandler);
  },
});

export const Chosen = meta.story();

export const NotChosen = meta.story({
  tags: ['!autodocs'],
  beforeEach: ({ msw }) => {
    msw.use(
      http.get('/api/admin/model-defaults', () =>
        HttpResponse.json(modelDefaults()),
      ),
    );
  },
});

export const BrokenAndNothingToChoose = meta.story({
  tags: ['!autodocs'],
  beforeEach: ({ msw }) => {
    msw.use(
      http.get('/api/admin/models', () =>
        HttpResponse.json([
          catalogModel({
            id: CHAT_MODEL,
            name: 'Claude Haiku 4.5',
            enabled: false,
          }),
        ]),
      ),
      http.get('/api/admin/model-defaults', () =>
        HttpResponse.json(modelDefaults({ chatModel: CHAT_MODEL })),
      ),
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
