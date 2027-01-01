import preview from '#.storybook/preview';
import { fn, screen } from 'storybook/test';

import { ModelProviderDialog } from '@/features/admin/models/model-provider-dialog';
import { ShellServicesProvider } from '@ui/testing/shell-services';
import { startingWith, text } from '../testing/play';

import { ANTHROPIC, GATEWAY } from './data';

const meta = preview.meta({
  title: 'Blocks/Admin models/Model provider dialog',
  component: ModelProviderDialog,
  args: {
    open: true,
    onOpenChange: fn(),
    provider: null,
    reloadAll: fn(),
    checkConnection: fn(),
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
        component: `"Add provider" and "Edit", one form.

- Name and type are chosen once: they are the first part of every model ID.
- The type puts its own name into "Name" until the name is typed by hand.
- A saved key never comes back: only its last four characters are shown, and typing replaces it.
- "Save" sends nothing while nothing has changed.
- The notice after a save offers "Check connection"; the check then runs under the provider's row.`,
      },
    },
  },
});

export const Add = meta.story();

export const AddCompatible = meta.story({
  tags: ['!autodocs'],
  play: async ({ userEvent }) => {
    await userEvent.click(
      await screen.findByRole('radio', {
        name: startingWith(text('admin.models.kind.openai_compatible.label')),
      }),
    );
  },
});

export const Edit = meta.story({
  tags: ['!autodocs'],
  args: { provider: ANTHROPIC },
});

export const EditWithoutKey = meta.story({
  tags: ['!autodocs'],
  args: { provider: GATEWAY },
});

export const Invalid = meta.story({
  tags: ['!autodocs'],
  play: async ({ userEvent }) => {
    await userEvent.clear(
      await screen.findByLabelText(text('admin.models.providerDialog.name')),
    );

    await userEvent.type(
      screen.getByLabelText(text('admin.models.providerDialog.baseUrl')),
      'not an address',
    );

    await userEvent.click(
      screen.getByRole('button', {
        name: text('admin.models.providerDialog.add'),
      }),
    );
  },
});

export const Narrow = meta.story({
  tags: ['!autodocs'],
  globals: { viewport: { value: 'mobile2' } },
});
