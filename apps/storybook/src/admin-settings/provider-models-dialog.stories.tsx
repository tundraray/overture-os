import preview from '#.storybook/preview';
import { delay, http, HttpResponse } from 'msw';
import { fn, screen } from 'storybook/test';

import type { ProviderModelsLoad } from '@overture-os/contracts';

import { ProviderModelsDialog } from '@/features/admin/models/provider-models-dialog';
import { apiError } from '@/test/api-error';
import { ShellServicesProvider } from '@ui/testing/shell-services';
import { text } from '../testing/play';

import { DEFAULTS, GATEWAY, GATEWAY_MODELS } from './data';

const models = '/api/admin/model-providers/:name/models';

const answers = (load: ProviderModelsLoad) =>
  http.get(models, () => HttpResponse.json(load));

type Played = {
  userEvent: { click: (element: Element) => Promise<void> };
};

const tick = async ({ userEvent }: Played, ...names: string[]) => {
  for (const name of names) {
    await userEvent.click(await screen.findByRole('checkbox', { name }));
  }
};

const review = async (context: Played, ...names: string[]) => {
  await tick(context, ...names);

  await context.userEvent.click(
    screen.getByRole('button', { name: text('admin.models.load.next') }),
  );
};

const add = async ({ userEvent }: Played, count: number) => {
  await userEvent.click(
    await screen.findByRole('button', {
      name: text('admin.models.load.add', { count }),
    }),
  );
};

const meta = preview.meta({
  title: 'Blocks/Admin models/Provider models dialog',
  component: ProviderModelsDialog,
  args: {
    open: true,
    onOpenChange: fn(),
    provider: GATEWAY,
    defaults: DEFAULTS,
    reloadAll: fn(),
  },
  decorators: [
    (Story) => (
      <ShellServicesProvider>
        <Story />
      </ShellServicesProvider>
    ),
  ],
  beforeEach: ({ msw }) => {
    msw.use(answers({ result: 'works', models: GATEWAY_MODELS }));
  },
  parameters: {
    docs: {
      description: {
        component: `"Load models" of a provider: "Pick" from the provider's list, then "Review" what it reported, in one window. Every opening reads the list anew and keeps no ticks or edits.

**Choosing rows**
- A click on a row or Space on its checkbox ticks it; a ticked row has no fill. A checkbox is named by the model.
- A model already in the catalog cannot be ticked, and its badge says why.
- "Select all shown" ticks and unticks the rows the filter shows now; it is mixed when some of them are ticked.
- The filter looks in names and IDs; the number found is announced, and so is the number of models loaded.
- "Next" stays focusable with nothing ticked and says "Tick at least one model".

**Edit rows**
- A field in a row has no label of its own: it is named "{column}: {model}".
- The chevron "All fields: {model}" opens the rest of the fields; a row with an error there opens by itself.
- A field's error is its description, under the field.
- "Remove from list" drops the row and moves focus to the next one, else the previous one; the last one returns to "Pick".
- "Next" leads to the first empty required field. "Add" with a gap names the model and the field and moves focus there.
- A model added by someone else meanwhile is marked "in catalog", and focus goes to its remove button. Nothing is added.
- While adding, the fields are blocked and the progress is announced.
- Below 768 px every field is in the opened part of the row.

Focus opens on the filter and stays in the window; Esc closes it. Tab follows the order on screen.`,
      },
    },
  },
});

export const Pick = meta.story();

export const PickSome = meta.story({
  tags: ['!autodocs'],
  play: async (context) => {
    await tick(context, 'Qwen3 235B', 'GLM 5');
  },
});

export const Filtered = meta.story({
  tags: ['!autodocs'],
  play: async ({ userEvent }) => {
    await screen.findByRole('checkbox', { name: 'GLM 5' });
    await userEvent.type(screen.getByRole('searchbox'), 'qwen');
  },
});

export const NothingFound = meta.story({
  tags: ['!autodocs'],
  play: async ({ userEvent }) => {
    await screen.findByRole('checkbox', { name: 'GLM 5' });
    await userEvent.type(screen.getByRole('searchbox'), 'mistral');
  },
});

export const Loading = meta.story({
  tags: ['!autodocs'],
  beforeEach: ({ msw }) => {
    msw.use(http.get(models, () => delay('infinite')));
  },
});

export const LoadFailed = meta.story({
  tags: ['!autodocs'],
  beforeEach: ({ msw }) => {
    msw.use(
      http.get(models, () => apiError(500, 'INTERNAL', 'Internal error')),
    );
  },
});

export const KeyRejected = meta.story({
  tags: ['!autodocs'],
  beforeEach: ({ msw }) => {
    msw.use(
      answers({ result: 'key_rejected', message: '401 invalid api key' }),
    );
  },
});

export const NoModels = meta.story({
  tags: ['!autodocs'],
  beforeEach: ({ msw }) => {
    msw.use(answers({ result: 'works', models: [] }));
  },
});

export const Review = meta.story({
  tags: ['!autodocs'],
  play: async (context) => {
    await review(context, 'Qwen3 235B', 'GLM 5', 'gateway/nomic-embed');
  },
});

export const ReviewAllFields = meta.story({
  tags: ['!autodocs'],
  play: async (context) => {
    await review(context, 'Qwen3 235B');

    await context.userEvent.click(
      await screen.findByRole('button', {
        name: text('admin.models.load.allFields', { model: 'Qwen3 235B' }),
      }),
    );
  },
});

export const MissingFields = meta.story({
  tags: ['!autodocs'],
  play: async (context) => {
    await review(context, 'Qwen3 235B', 'GLM 5', 'gateway/nomic-embed');
    await add(context, 3);
  },
});

export const AlreadyInCatalog = meta.story({
  tags: ['!autodocs'],
  beforeEach: ({ msw }) => {
    msw.use(
      http.post('/api/admin/models', () =>
        apiError(409, 'MODEL_ID_TAKEN', 'The model id is taken', {
          model: 'gateway/qwen3-235b',
        }),
      ),
    );
  },
  play: async (context) => {
    await review(context, 'Qwen3 235B');
    await add(context, 1);
  },
});

export const Adding = meta.story({
  tags: ['!autodocs'],
  beforeEach: ({ msw }) => {
    msw.use(http.post('/api/admin/models', () => delay('infinite')));
  },
  play: async (context) => {
    await review(context, 'Qwen3 235B');
    await add(context, 1);
  },
});

export const PickNarrow = meta.story({
  tags: ['!autodocs'],
  globals: { viewport: { value: 'mobile2' } },
});

export const ReviewNarrow = meta.story({
  tags: ['!autodocs'],
  globals: { viewport: { value: 'mobile2' } },
  play: async (context) => {
    await review(context, 'Qwen3 235B', 'GLM 5');

    await context.userEvent.click(
      await screen.findByRole('button', {
        name: text('admin.models.load.allFields', { model: 'GLM 5' }),
      }),
    );
  },
});
