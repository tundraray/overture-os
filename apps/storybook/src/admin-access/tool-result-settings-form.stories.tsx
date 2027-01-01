import preview from '#.storybook/preview';
import { delay, http } from 'msw';

import { ToolResultSettingsForm } from '@/features/admin/servers/tool-result-settings-form';
import { apiError } from '@/test/api-error';
import { ShellServicesProvider } from '@ui/testing/shell-services';
import { startingWith, text } from '../testing/play';

const PATH = '/api/admin/tool-results/settings';

const meta = preview.meta({
  title: 'Blocks/Admin servers/Tool result settings form',
  component: ToolResultSettingsForm,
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
          'When a tool answer reaches the agent as a reference, how much of it the reference shows and how much one read returns; one "Save" for the three, available once a value differs.',
      },
    },
  },
});

export const Saved = meta.story({});

export const Invalid = meta.story({
  tags: ['!autodocs'],
  play: async ({ canvas, userEvent }) => {
    const field = await canvas.findByRole('textbox', {
      name: startingWith(text('admin.servers.toolResults.previewChars')),
    });

    await userEvent.clear(field);
    await userEvent.type(field, '90000');

    await userEvent.click(
      canvas.getByRole('button', {
        name: text('admin.servers.toolResults.save'),
      }),
    );
  },
});

export const Loading = meta.story({
  tags: ['!autodocs'],
  beforeEach: ({ msw }) => {
    msw.use(http.get(PATH, () => delay('infinite')));
  },
});

export const LoadFailed = meta.story({
  tags: ['!autodocs'],
  beforeEach: ({ msw }) => {
    msw.use(http.get(PATH, () => apiError(500, 'INTERNAL', 'Internal error')));
  },
});

export const Narrow = meta.story({
  tags: ['!autodocs'],
  globals: { viewport: { value: 'mobile2' } },
});
