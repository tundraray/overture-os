import preview from '#.storybook/preview';
import { fn } from 'storybook/test';

import type { ThreadFile } from '@overture-os/contracts';
import {
  fileSummary,
  FIXTURE_TIME,
  fixtureId,
} from '@overture-os/contracts/testing';

import {
  ConversationFileRow,
  ConversationFiles,
} from '@ui/elements/conversation-files';
import type { Resource } from '@ui/lib';

const FILES: ThreadFile[] = [
  {
    ...fileSummary(fixtureId(1), 'incidents.csv'),
    createdAt: FIXTURE_TIME,
    addedBy: null,
  },
  {
    ...fileSummary(fixtureId(2), 'errors-by-hour.log'),
    createdAt: FIXTURE_TIME,
    addedBy: { agentId: 'a1', name: 'Log collector', chat: false },
  },
];

const read = (
  status: Resource<unknown>['status'],
  files?: ThreadFile[],
): Resource<{ files: ThreadFile[] }> => ({
  status,
  data: files === undefined ? undefined : { files },
  error: null,
  reload: fn(),
});

const meta = preview.meta({
  title: 'Blocks/Side panel/Conversation files',
  component: ConversationFiles,
  args: {
    files: read('ready', FILES),
    renderRow: (file: ThreadFile, info: string) => (
      <ConversationFileRow
        file={file}
        info={info}
        separateDownload
        download={fn()}
        renderTarget={(className, children) => (
          <button type="button" className={className}>
            {children}
          </button>
        )}
      />
    ),
  },
  decorators: [
    (Story) => (
      <div className="flex min-h-64 max-w-sm flex-col">
        <Story />
      </div>
    ),
  ],
  parameters: {
    docs: {
      description: {
        component:
          'The "Files" view of the side panel: every file of the conversation, newest first. After "Try again" focus goes to the first row, or to the line of the empty state. The rules of a file row are those of the conversation file.',
      },
    },
  },
});

export const Files = meta.story();
export const Loading = meta.story({ args: { files: read('loading') } });
export const Empty = meta.story({ args: { files: read('ready', []) } });
export const Failed = meta.story({ args: { files: read('error') } });
