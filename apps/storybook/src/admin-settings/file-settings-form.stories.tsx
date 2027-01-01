import preview from '#.storybook/preview';
import { delay, http, HttpResponse } from 'msw';

import { FileSettingsForm } from '@/features/admin/models/file-settings-form';
import { apiError } from '@/test/api-error';
import { fileSettings } from '@/test/fixtures';
import { ShellServicesProvider } from '@ui/testing/shell-services';
import { text } from '../testing/play';

const files = '/api/admin/files';

const meta = preview.meta({
  title: 'Blocks/Admin settings/File settings form',
  component: FileSettingsForm,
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
          'The largest file of a conversation, for attachments and for files agents save. It is read and saved apart from the other blocks of "Models"; the new limit applies from the next upload.',
      },
    },
  },
});

export const Filled = meta.story();

export const Invalid = meta.story({
  tags: ['!autodocs'],
  play: async ({ canvas, userEvent }) => {
    const field = await canvas.findByLabelText(
      text('admin.models.files.maxFileMb'),
    );

    await userEvent.clear(field);
    await userEvent.type(field, 'plenty');

    await userEvent.click(
      canvas.getByRole('button', { name: text('admin.models.files.save') }),
    );
  },
});

export const Saved = meta.story({
  tags: ['!autodocs'],
  beforeEach: ({ msw }) => {
    msw.use(http.put(files, () => HttpResponse.json(fileSettings())));
  },
  play: async ({ canvas, userEvent }) => {
    const field = await canvas.findByLabelText(
      text('admin.models.files.maxFileMb'),
    );

    await userEvent.clear(field);
    await userEvent.type(field, '25');

    await userEvent.click(
      canvas.getByRole('button', { name: text('admin.models.files.save') }),
    );
  },
});

export const Loading = meta.story({
  tags: ['!autodocs'],
  beforeEach: ({ msw }) => {
    msw.use(http.get(files, () => delay('infinite')));
  },
});

export const LoadFailed = meta.story({
  tags: ['!autodocs'],
  beforeEach: ({ msw }) => {
    msw.use(http.get(files, () => apiError(500, 'INTERNAL', 'Internal error')));
  },
});
