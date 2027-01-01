import preview from '#.storybook/preview';
import { http } from 'msw';
import { screen } from 'storybook/test';

import { apiError } from '@/test/api-error';
import { DeleteRecordDialog } from '@ui/features/library/delete-record-dialog';
import { text } from '../testing/play';

import {
  AGENT,
  DEEP_AGENT,
  libraryHandler,
  LibraryParts,
  MY_PLUGIN,
  SKILL,
} from './data';

const meta = preview.meta({
  title: 'Blocks/Library dialogs/Delete record dialog',
  component: DeleteRecordDialog,
  args: { record: AGENT, open: true, onOpenChange: () => undefined },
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
          'Confirms deleting one’s own record, a plugin its lead deletes or a system record the administrator created, and says what goes with it. An alert dialog: focus starts on "Cancel"; a refusal stays in the dialog; after the deletion focus moves to the page’s title, since the control that opened it is gone.',
      },
    },
  },
  beforeEach: ({ msw }) => {
    msw.use(libraryHandler());
  },
});

export const Agent = meta.story();

export const Skill = meta.story({
  tags: ['!autodocs'],
  args: { record: SKILL },
});

export const DeepAgent = meta.story({
  tags: ['!autodocs'],
  args: { record: DEEP_AGENT },
});

export const Plugin = meta.story({
  tags: ['!autodocs'],
  args: { record: MY_PLUGIN },
});

export const Refused = meta.story({
  tags: ['!autodocs'],
  beforeEach: ({ msw }) => {
    msw.use(
      http.delete(`/api/library/${AGENT.id}`, () =>
        apiError(500, 'INTERNAL', 'Database is unavailable'),
      ),
      libraryHandler(),
    );
  },
  play: async ({ userEvent }) => {
    await userEvent.click(
      await screen.findByRole('button', {
        name: text('library.delete.confirm'),
      }),
    );
  },
});

export const Narrow = meta.story({
  tags: ['!autodocs'],
  globals: { viewport: { value: 'mobile2' } },
});
