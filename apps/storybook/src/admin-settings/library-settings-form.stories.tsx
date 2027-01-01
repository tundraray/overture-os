import preview from '#.storybook/preview';
import { http, HttpResponse } from 'msw';

import { LibrarySettingsForm } from '@/features/admin/library/library-settings-form';
import { ShellServicesProvider } from '@ui/testing/shell-services';
import { text } from '../testing/play';

import { failsToLoad, neverLoads } from './data';

const settings = '/api/admin/library/settings';

const answer = () =>
  HttpResponse.json({ defaultMaxTurns: 20, updatedAt: null });

const meta = preview.meta({
  title: 'Blocks/Admin settings/Library settings form',
  component: LibrarySettingsForm,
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
          'The step limit a new agent or deep agent starts with. Records that exist keep their own.',
      },
    },
  },
  beforeEach: ({ msw }) => {
    msw.use(http.get(settings, answer), http.put(settings, answer));
  },
});

export const Filled = meta.story();

export const Invalid = meta.story({
  tags: ['!autodocs'],
  play: async ({ canvas, userEvent }) => {
    const field = await canvas.findByLabelText(
      text('admin.library.settings.defaultMaxTurns'),
    );

    await userEvent.clear(field);
    await userEvent.type(field, '0');

    await userEvent.click(
      canvas.getByRole('button', { name: text('admin.library.settings.save') }),
    );
  },
});

export const Saved = meta.story({
  tags: ['!autodocs'],
  play: async ({ canvas, userEvent }) => {
    const field = await canvas.findByLabelText(
      text('admin.library.settings.defaultMaxTurns'),
    );

    await userEvent.clear(field);
    await userEvent.type(field, '40');

    await userEvent.click(
      canvas.getByRole('button', { name: text('admin.library.settings.save') }),
    );
  },
});

export const Loading = meta.story({
  tags: ['!autodocs'],
  ...neverLoads(settings),
});

export const LoadFailed = meta.story({
  tags: ['!autodocs'],
  ...failsToLoad(settings),
});
