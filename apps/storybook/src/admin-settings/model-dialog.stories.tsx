import preview from '#.storybook/preview';
import { http } from 'msw';
import { fn, screen } from 'storybook/test';

import { ModelDialog } from '@/features/admin/models/model-dialog';
import { apiError } from '@/test/api-error';
import { ShellServicesProvider } from '@ui/testing/shell-services';
import { text } from '../testing/play';

import { CATALOG, DEFAULTS, PROVIDERS } from './data';

const meta = preview.meta({
  title: 'Blocks/Admin models/Model dialog',
  component: ModelDialog,
  args: {
    open: true,
    onOpenChange: fn(),
    model: null,
    providers: PROVIDERS,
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
  parameters: {
    docs: {
      description: {
        component: `"Add model" by hand and "Edit" of a catalog model, one form.

- Provider, purpose, ID and dimensions are chosen once: an edit shows them as text.
- The ID is previewed under the name at the provider while it is typed.
- A provider without embedding models keeps the purpose "Chat" and says why.
- Changing the purpose clears the fields of the other one.
- An empty description, window or output limit means "none". Prices take up to nine decimals.
- A taken ID is the error of "Model name at the provider"; errors take focus to the first wrong field. Focus stays in the dialog, Esc closes it.
- After an add the notice offers "Make default" while the purpose has no default model.`,
      },
    },
  },
});

export const Add = meta.story();

export const AddEmbedding = meta.story({
  tags: ['!autodocs'],
  args: { providers: [PROVIDERS[1]!] },
  play: async ({ userEvent }) => {
    await userEvent.click(
      await screen.findByRole('radio', {
        name: text('admin.models.dialog.embedding'),
      }),
    );
  },
});

export const EditChat = meta.story({
  tags: ['!autodocs'],
  args: { model: CATALOG[1]! },
});

export const EditEmbedding = meta.story({
  tags: ['!autodocs'],
  args: { model: CATALOG[2]! },
});

export const Invalid = meta.story({
  tags: ['!autodocs'],
  play: async ({ userEvent }) => {
    await userEvent.click(
      await screen.findByRole('button', {
        name: text('admin.models.addModel'),
      }),
    );
  },
});

export const TakenId = meta.story({
  tags: ['!autodocs'],
  args: { providers: [PROVIDERS[0]!] },
  beforeEach: ({ msw }) => {
    msw.use(
      http.post('/api/admin/models', () =>
        apiError(409, 'MODEL_ID_TAKEN', 'The model id is taken'),
      ),
    );
  },
  play: async ({ userEvent }) => {
    await userEvent.type(
      await screen.findByLabelText(text('admin.models.dialog.modelName')),
      'claude-haiku-4-5',
    );

    await userEvent.type(
      screen.getByLabelText(text('admin.models.dialog.name')),
      'Claude Haiku 4.5',
    );

    for (const price of [
      'input',
      'output',
      'cacheWrite',
      'cacheRead',
    ] as const) {
      await userEvent.type(
        screen.getByLabelText(
          text(`admin.models.dialog.price.${price}UsdPerMTok`),
        ),
        '1',
      );
    }

    await userEvent.click(
      screen.getByRole('button', { name: text('admin.models.addModel') }),
    );
  },
});

export const Narrow = meta.story({
  tags: ['!autodocs'],
  args: { model: CATALOG[1]! },
  globals: { viewport: { value: 'mobile2' } },
});
