import preview from '#.storybook/preview';
import { delay, http, HttpResponse } from 'msw';
import { fn } from 'storybook/test';

import { fileContentUrl } from '@overture-os/client';
import type { ThreadFile } from '@overture-os/contracts';
import {
  fileSummary,
  FIXTURE_TIME,
  fixtureId,
} from '@overture-os/contracts/testing';

import { FileTab } from '@ui/features/chat/file-tab';
import { ShellServicesProvider } from '@ui/testing/shell-services';

const FILE: ThreadFile = {
  ...fileSummary(fixtureId(61), 'incidents.csv'),
  size: 8_808_038,
  createdAt: FIXTURE_TIME,
  addedBy: null,
};

const TEXT = `service,errors,first_seen
checkout,118,2026-12-20T02:14
gateway,14,2026-12-20T02:11
payments,3,2026-12-20T02:40`;

const listed = (files: ThreadFile[]) =>
  http.get('/api/threads/t1/files', () => HttpResponse.json({ files }));

const content = http.get(fileContentUrl(FILE.id), () =>
  HttpResponse.text(TEXT, { status: 206 }),
);

const meta = preview.meta({
  title: 'Blocks/Side panel/File tab',
  component: FileTab,
  args: {
    tab: { kind: 'file', threadId: 't1', fileId: FILE.id, name: FILE.name },
    onClose: fn(),
  },
  decorators: [
    (Story) => (
      <ShellServicesProvider>
        <div className="h-96 overflow-auto p-4">
          <Story />
        </div>
      </ShellServicesProvider>
    ),
  ],
  parameters: {
    docs: {
      description: {
        component:
          'The tab of a conversation file: its name, a line about it, “Download” and the contents. A file deleted since, or of a kind the panel does not show, reads as a failed read with a way to close the tab.',
      },
    },
  },
  beforeEach: ({ msw }) => {
    msw.use(listed([FILE]), content);
  },
});

export const Text = meta.story();

export const Loading = meta.story({
  tags: ['!autodocs'],
  beforeEach: ({ msw }) => {
    msw.use(http.get('/api/threads/t1/files', () => delay('infinite')));
  },
});

export const Deleted = meta.story({
  tags: ['!autodocs'],
  beforeEach: ({ msw }) => {
    msw.use(listed([]));
  },
});
