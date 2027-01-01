import preview from '#.storybook/preview';
import { http } from 'msw';
import { screen } from 'storybook/test';

import { apiError } from '@/test/api-error';
import { RollbackRecordDialog } from '@ui/features/library/rollback-record-dialog';
import { text } from '../testing/play';

import { libraryHandler, LibraryParts, MY_PLUGIN } from './data';

const meta = preview.meta({
  title: 'Blocks/Library dialogs/Rollback record dialog',
  component: RollbackRecordDialog,
  args: {
    record: MY_PLUGIN,
    toVersion: 2,
    body: 'Colleagues get the composition of version 2. The draft stays as it is.',
    open: true,
    onOpenChange: () => undefined,
  },
  decorators: [
    (Story) => (
      <LibraryParts>
        <div className="min-h-96">
          <Story />
        </div>
      </LibraryParts>
    ),
  ],
  parameters: {
    docs: {
      description: {
        component:
          'Confirms returning a plugin or an app from its active version to an earlier one, and says what changes and what stays. An alert dialog with focus on "Cancel"; a refusal stays in the dialog.',
      },
    },
  },
  beforeEach: ({ msw }) => {
    msw.use(libraryHandler());
  },
});

export const Confirmation = meta.story();

export const Refused = meta.story({
  tags: ['!autodocs'],
  beforeEach: ({ msw }) => {
    msw.use(
      http.post(`/api/library/${MY_PLUGIN.id}/rollback`, () =>
        apiError(500, 'INTERNAL', 'Database is unavailable'),
      ),
      libraryHandler(),
    );
  },
  play: async ({ userEvent }) => {
    await userEvent.click(
      await screen.findByRole('button', {
        name: text('library.pluginPage.rollbackConfirm'),
      }),
    );
  },
});

export const Narrow = meta.story({
  tags: ['!autodocs'],
  globals: { viewport: { value: 'mobile2' } },
});
