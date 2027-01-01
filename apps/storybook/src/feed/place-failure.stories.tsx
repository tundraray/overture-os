import preview from '#.storybook/preview';

import { PlaceError } from '@ui/features/chat/cli/cli-place';
import { PlaceFailure } from '@ui/features/chat/cli/place-failure';
import { InShell } from '../environments';

const meta = preview.meta({
  title: 'Blocks/Chat notices/Place failure',
  component: PlaceFailure,
  args: {
    error: new PlaceError({ status: 'folder_not_chosen' }, 'claude_code', null),
    started: false,
  },
  decorators: [
    (Story) => (
      <InShell>
        <Story />
      </InShell>
    ),
  ],
  parameters: {
    docs: {
      description: {
        component:
          'Why the folder of a CLI’s conversation could not be prepared on this computer: the words of the line under the field.',
      },
    },
  },
});

export const FolderNotChosen = meta.story();

export const FolderUnavailable = meta.story({
  args: {
    error: new PlaceError(
      { status: 'folder_unavailable' },
      'claude_code',
      'D:\\Work\\Reports',
    ),
    started: true,
  },
});

export const FileNotSaved = meta.story({
  args: {
    error: new PlaceError(
      {
        status: 'file_not_saved',
        file: 'orders.csv',
        reason: 'The disk is full',
      },
      'claude_code',
      null,
    ),
    started: true,
  },
});
