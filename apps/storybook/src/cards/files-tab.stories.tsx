import preview from '#.storybook/preview';
import { delay, http, HttpResponse } from 'msw';

import type { ThreadFile } from '@overture-os/contracts';
import {
  fileSummary,
  FIXTURE_TIME,
  fixtureId,
} from '@overture-os/contracts/testing';

import { apiError } from '@/test/api-error';
import { FilesTab } from '@ui/features/chat/files-tab';
import { ShellServicesProvider } from '@ui/testing/shell-services';
import { uses } from '../handlers';

const FILES: ThreadFile[] = ['incidents.csv', 'review.md'].map(
  (name, index) => ({
    ...fileSummary(fixtureId(64 + index), name),
    createdAt: FIXTURE_TIME,
    addedBy: index === 0 ? null : { agentId: 'root', name: 'Chat', chat: true },
  }),
);

const answers = (resolver: Parameters<typeof http.get>[1]) =>
  uses(http.get('/api/threads/t1/files', resolver));

const meta = preview.meta({
  title: 'Blocks/Side panel/Files tab',
  component: FilesTab,
  args: { threadId: 't1' },
  decorators: [
    (Story) => (
      <ShellServicesProvider>
        <div className="flex h-96 max-w-md flex-col p-4">
          <Story />
        </div>
      </ShellServicesProvider>
    ),
  ],
  parameters: {
    docs: {
      description: {
        component:
          'The “Files” view of a conversation: every file of it, newest first, read again while it is open, so a file an agent saves stands first. After “Try again” focus goes to the first row or to the line of the empty state.',
      },
    },
  },
  ...answers(() => HttpResponse.json({ files: FILES })),
});

export const Listed = meta.story();

export const Empty = meta.story({
  tags: ['!autodocs'],
  ...answers(() => HttpResponse.json({ files: [] })),
});

export const Loading = meta.story({
  tags: ['!autodocs'],
  ...answers(() => delay('infinite')),
});

export const ReadFailed = meta.story({
  tags: ['!autodocs'],
  ...answers(() => apiError(500, 'INTERNAL', 'Something went wrong')),
});
