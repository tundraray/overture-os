import preview from '#.storybook/preview';
import { delay, http, HttpResponse } from 'msw';
import { fn } from 'storybook/test';

import type {
  FileSummary,
  PluginActions,
  ProjectFolderValue,
} from '@overture-os/contracts';
import {
  conversationView,
  fileSummary,
  fixtureId,
} from '@overture-os/contracts/testing';

import { apiError } from '@/test/api-error';
import type { AppRecord } from '@ui/features/apps/app-read';
import { AppView } from '@ui/features/apps/app-view';
import { projectsOnComputer } from '@ui/testing/computer';
import { InConversation, Platform } from '../environments';
import { conversationHandlers } from '../handlers';
import { text } from '../testing/play';

import { APP, appRecord } from './data';

const PROGRAM = [
  'root = App("Project folder", [changes])',
  'list = Query("list_changes", {}, {repository: false})',
  'changes = FolderChanges(list, "add_file")',
].join('\n');

const RECORD: AppRecord = appRecord(PROGRAM, {
  name: 'Project folder',
  mine: false,
  author: null,
  plugin: { id: fixtureId(31), name: 'project_folder', key: 'project_folder' },
});

const ACTIONS: PluginActions = {
  pluginId: fixtureId(31),
  key: 'project_folder',
  name: 'Project folder',
  enabled: true,
  appId: APP,
  tab: true,
  actions: [],
};

const CHANGES: ProjectFolderValue<'list_changes'> = {
  repository: true,
  files: [
    { path: 'reports/totals.csv', status: 'modified' },
    { path: 'reports/2026/december/refunds-by-region.csv', status: 'added' },
    { path: 'summary.md', status: 'renamed', from: 'notes.md' },
    { path: 'old.csv', status: 'deleted' },
  ],
};

const UPLOADED: FileSummary = fileSummary(fixtureId(70), 'totals.csv');

const list = (value: ProjectFolderValue<'list_changes'>) =>
  http.post(`/api/apps/${APP}/code/list_changes`, () =>
    HttpResponse.json({ value }),
  );

const failed = (text: string) =>
  apiError(422, 'APP_FUNCTION_FAILED', 'Function failed', {
    reason: 'exception',
    text,
    timeoutSeconds: 30,
  });

/** The tab of the project folder’s plugin, in the desktop app or, with `onComputer` off, in a browser. */
function FolderTab({
  onComputer = true,
  threadId = 't1',
}: {
  onComputer?: boolean;
  /** `null` — a new chat, which has no conversation yet. */
  threadId?: string | null;
}) {
  return (
    <Platform
      projectsOnComputer={onComputer ? projectsOnComputer() : undefined}
    >
      <InConversation threadId="t1">
        <section aria-label="Project folder" tabIndex={-1} className="max-w-xl">
          <AppView
            record={RECORD}
            plugin={{
              actions: ACTIONS,
              place: threadId === null ? {} : { threadId },
              projectId: 'p1',
            }}
            onUnavailable={fn()}
            toChat={null}
            toField={fn()}
          />
        </section>
      </InConversation>
    </Platform>
  );
}

const meta = preview.meta({
  title: 'Blocks/Space/Folder changes',
  component: FolderTab,
  parameters: {
    docs: {
      description: {
        component: [
          'The uncommitted changes of the project’s folder, in the tab of the shipped plugin “Project folder”: the list comes from the user’s computer through the server, and “Add to chat” attaches a file to the message being written by the same action the agent calls. A deleted file cannot be added. The list is read again by “Refresh” and after a call in the conversation that may have changed files.',
          'The button of a row is named “Add to chat: {file}” and keeps the focus while the file goes; its end is announced politely and the row says “In your message”. Without a conversation the buttons stay with “Start a chat first”. A failed read says why, and in the desktop app offers to choose the folder.',
        ].join('\n\n'),
      },
    },
  },
  beforeEach: ({ msw }) => {
    msw.use(
      ...conversationHandlers(conversationView()),
      list(CHANGES),
      http.post('/api/threads/t1/actions', () =>
        HttpResponse.json({ value: UPLOADED }),
      ),
    );
  },
});

export const Changes = meta.story();

export const Loading = meta.story({
  tags: ['!autodocs'],
  beforeEach: ({ msw }) => {
    msw.use(
      http.post(`/api/apps/${APP}/code/list_changes`, async () => {
        await delay('infinite');
        return HttpResponse.json({ value: CHANGES });
      }),
    );
  },
});

export const NoChanges = meta.story({
  tags: ['!autodocs'],
  beforeEach: ({ msw }) => {
    msw.use(list({ repository: true, files: [] }));
  },
});

export const NotUnderGit = meta.story({
  tags: ['!autodocs'],
  beforeEach: ({ msw }) => {
    msw.use(list({ repository: false }));
  },
});

export const ReadFailed = meta.story({
  tags: ['!autodocs'],
  beforeEach: ({ msw }) => {
    msw.use(
      http.post(`/api/apps/${APP}/code/list_changes`, () =>
        failed('The folder D:\\Work\\Reports is not found.'),
      ),
    );
  },
});

export const FileAdded = meta.story({
  tags: ['!autodocs'],
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(
      await canvas.findByRole('button', {
        name: text('apps.folder.addLabel', { file: 'reports/totals.csv' }),
      }),
    );
  },
});

export const AddFailed = meta.story({
  tags: ['!autodocs'],
  beforeEach: ({ msw }) => {
    msw.use(
      http.post('/api/threads/t1/actions', () =>
        failed('The file is larger than 20 MB.'),
      ),
    );
  },
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(
      await canvas.findByRole('button', {
        name: text('apps.folder.addLabel', { file: 'reports/totals.csv' }),
      }),
    );
  },
});

export const WithoutChat = meta.story({
  tags: ['!autodocs'],
  args: { threadId: null },
});

export const InBrowser = meta.story({
  tags: ['!autodocs'],
  args: { onComputer: false },
});

export const Narrow = meta.story({
  globals: { viewport: { value: 'mobile2' } },
});
