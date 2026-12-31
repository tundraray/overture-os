import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';

import {
  createFeedStore,
  type ComposerSeed,
  type ThreadsApiClient,
} from '@overture-os/client';
import { silentAnnouncer } from '@overture-os/client/testing';
import {
  ActionCallBodySchema,
  type ActionCallBody,
  type FileSummary,
  type PluginActions,
} from '@overture-os/contracts';
import { conversationView, historyEntry } from '@overture-os/contracts/testing';

import type {
  ProjectFileChoice,
  ProjectsOnComputer,
} from '../../lib/app-platform';
import { useShellServices } from '../../lib/shell/shell-services';
import {
  act,
  render,
  screen,
  server,
  ShellServicesProvider,
  waitFor,
  within,
} from '../../test-support';
import { silentLogger, TestAppPlatform } from '../../testing/app-platform';
import { FeedProvider } from '../chat/feed/feed-context';

import type { AppRecord } from './app-read';
import { AppView } from './app-view';
import type { OpenPlugin } from './plugin-calls';

const FOLDER_APP: AppRecord = {
  id: 'app-1',
  kind: 'app',
  name: 'Project folder',
  description: '',
  version: 1,
  updatedAt: '2026-12-30T10:00:00.000Z',
  offerInChat: true,
  builtinKey: null,
  mine: false,
  author: null,
  audience: { roles: [] },
  plugin: { id: 'plugin-1', name: 'Project folder', key: 'project_folder' },
  enabled: null,
  composition: null,
  missingRights: [],
  canEdit: false,
  canShare: false,
  canDelete: false,
  content: {
    program: [
      'root = App("Project folder", [changes])',
      'list = Query("list_changes", {}, {repository: false})',
      'changes = FolderChanges(list, "add_file")',
    ].join('\n'),
    functions: [],
    actions: [],
  },
  consented: true,
};

const ACTIONS: PluginActions = {
  pluginId: 'plugin-1',
  key: 'project_folder',
  name: 'Project folder',
  enabled: true,
  appId: 'app-1',
  tab: true,
  actions: [
    {
      name: 'add_file',
      title: 'Add file',
      description: 'Adds a file',
      inputs: [],
      changes: false,
    },
  ],
};

const CHANGES = {
  repository: true,
  files: [
    { path: 'totals.csv', status: 'modified' },
    { path: 'old.csv', status: 'deleted' },
  ],
};

/** The answer about an action that failed, with its own words. */
const failed = (text: string) =>
  HttpResponse.json(
    {
      statusCode: 422,
      message: 'The function failed',
      errorCode: 'APP_FUNCTION_FAILED',
      reason: 'exception',
      text,
      timeoutSeconds: 30,
    },
    { status: 422 },
  );

const UPLOADED: FileSummary = {
  id: '00000000-0000-4000-8000-000000000001',
  name: 'totals.csv',
  mediaType: 'text/csv',
  kind: 'other',
  size: 10,
};

/** The tab of the conversation `t1` in a project, in the app's window on a computer with the project's folder. */
function renderTab({
  read = () => HttpResponse.json({ value: CHANGES }),
  addError = null,
  picked = { status: 'cancelled' },
  place = { threadId: 't1' },
  projectId = 'p1',
  desktop = true,
  folder = 'D:\\Work\\Reports',
  feed = null,
}: {
  read?: () => Response;
  /** Why adding a file fails; `null` — it is added. */
  addError?: string | null;
  picked?: ProjectFileChoice;
  desktop?: boolean;
  folder?: string | null;
  feed?: Parameters<typeof FeedProvider>[0]['feed'];
} & Partial<Pick<OpenPlugin, 'place' | 'projectId'>> = {}) {
  const reads: unknown[] = [];
  const fields: ComposerSeed[] = [];

  const Fields = () => {
    fields.push(useShellServices().composerSeed);
    return null;
  };

  const presses: ActionCallBody[] = [];

  server.use(
    http.post('/api/apps/app-1/code/list_changes', async ({ request }) => {
      reads.push(await request.json());
      return read();
    }),
    http.post('/api/threads/t1/actions', async ({ request }) => {
      const body = ActionCallBodySchema.parse(await request.json());
      presses.push(body);
      return addError === null
        ? HttpResponse.json({ value: UPLOADED })
        : failed(addError);
    }),
  );

  const projectsOnComputer: ProjectsOnComputer = {
    read: () => Promise.resolve({ folder, sidebar: {} }),
    chooseFolder: () => Promise.resolve(null),
    chooseFile: () => Promise.resolve(picked),
    saveSidebar: () => Promise.resolve(),
  };

  render(
    <TestAppPlatform overrides={desktop ? { projectsOnComputer } : {}}>
      <ShellServicesProvider>
        <Fields />
        <FeedProvider feed={feed}>
          <AppView
            record={FOLDER_APP}
            plugin={{ actions: ACTIONS, place, projectId }}
            onUnavailable={() => {}}
            toChat={null}
            toField={() => {}}
          />
        </FeedProvider>
      </ShellServicesProvider>
    </TestAppPlatform>,
  );

  /** The files attached to the message being written in `t1`. */
  const attached = () =>
    fields[0]
      .getState()
      .files.get('t1')
      ?.map((tile) =>
        tile.status === 'uploaded' ? tile.summary : tile.status,
      );

  return { reads, presses, attached };
}

const rowOf = async (file: string): Promise<HTMLElement> => {
  const row = (await screen.findAllByRole('listitem')).find((item) =>
    item.textContent.startsWith(file),
  );

  if (row === undefined) throw new Error(`No row of ${file}`);

  return row;
};

describe("the project folder's tab", () => {
  // Catches: the button reads instead of running the action, a file added twice by one glance at the list, a deleted
  // file offered, the focus lost with the button, a file that is said to be added and is in no message.
  it('adds a changed file and offers it again once the list is read anew', async () => {
    const user = userEvent.setup();
    const { reads, presses, attached } = renderTab();
    const row = within(await rowOf('totals.csv'));

    expect(
      within(await rowOf('old.csv')).queryByRole('button'),
    ).not.toBeInTheDocument();

    await user.click(
      row.getByRole('button', { name: 'Add to chat: totals.csv' }),
    );

    const added = await row.findByText('In your message');
    expect(added).toHaveFocus();
    expect(attached()).toEqual([UPLOADED]);

    expect(presses).toMatchObject([
      { action: 'add_file', args: { path: 'totals.csv' } },
    ]);

    expect(reads).toHaveLength(1);

    await user.click(screen.getByRole('button', { name: 'Refresh' }));

    expect(
      await row.findByRole('button', { name: 'Add to chat: totals.csv' }),
    ).toBeEnabled();

    expect(reads).toEqual([
      { args: {}, threadId: 't1' },
      { args: {}, threadId: 't1' },
    ]);
  });

  // Catches: a failed addition that looks like nothing happened or leaves the file without its button.
  it('says under the row why a file was not added', async () => {
    const user = userEvent.setup();
    renderTab({ addError: 'The file is larger than 20 MB' });
    const row = within(await rowOf('totals.csv'));
    await user.click(row.getByRole('button'));
    const alert = await row.findByRole('alert');

    expect(alert).toHaveTextContent(
      "Couldn't do it: The file is larger than 20 MB",
    );

    expect(
      within(alert).getByText('The file is larger than 20 MB'),
    ).toHaveAttribute('lang', 'en');

    expect(row.getByRole('button')).toHaveAttribute('aria-disabled', 'false');
  });

  // Catches: a file outside the project's folder sent to the server.
  it.each<{ picked: ProjectFileChoice; paths: string[]; shown: RegExp }>([
    {
      picked: { status: 'outside' },
      paths: [],
      shown: /not from the project folder/,
    },
    {
      picked: { status: 'chosen', path: 'out/report.xlsx' },
      paths: ['out/report.xlsx'],
      shown: /^In your message$/,
    },
  ])(
    'another file of the system window: $picked.status',
    async ({ picked, paths, shown }) => {
      const user = userEvent.setup();
      const { presses } = renderTab({ picked });

      await user.click(
        await screen.findByRole('button', { name: 'Add another file…' }),
      );

      expect(await screen.findByText(shown)).toBeInTheDocument();
      expect(presses.map(({ args }) => args.path)).toEqual(paths);
    },
  );

  // Catches: a new chat of a project that reads no folder or lets a file be added to no conversation.
  it("reads the project's folder in a new chat, where nothing is added yet", async () => {
    const { reads } = renderTab({ place: { projectId: 'p1' } });
    const row = within(await rowOf('totals.csv'));
    expect(reads).toEqual([{ args: {}, projectId: 'p1' }]);

    for (const button of [
      row.getByRole('button'),
      screen.getByRole('button', { name: 'Add another file…' }),
    ]) {
      expect(button).toHaveAttribute('aria-disabled', 'true');
      expect(button).toHaveAccessibleDescription('Start a chat first');
    }
  });

  // Catches: a list that failed without its error, or no way out of it.
  it.each<{
    name: string;
    tab: Parameters<typeof renderTab>[0];
    text: string;
    buttons: string[];
  }>([
    {
      name: 'nothing changed',
      tab: {
        read: () => HttpResponse.json({ value: { ...CHANGES, files: [] } }),
      },
      text: 'No uncommitted changes',
      buttons: ['Refresh', 'Add another file…'],
    },
    {
      name: 'a folder without git',
      tab: { read: () => HttpResponse.json({ value: { repository: false } }) },
      text: 'The folder is not under git, so there is no list of changes',
      buttons: ['Refresh', 'Add another file…'],
    },
    {
      name: 'an action that failed on the computer',
      tab: { read: () => failed('git is not installed') },
      text: 'git is not installed',
      buttons: ['Try again', 'Change', 'Add another file…'],
    },
    {
      name: 'no folder chosen',
      tab: { read: () => failed('No folder is chosen'), folder: null },
      text: 'No folder is chosen',
      buttons: ['Try again', 'Choose folder'],
    },
    {
      name: 'Web',
      tab: { read: () => failed('No computer'), desktop: false },
      text: 'No computer',
      buttons: ['Try again'],
    },
    {
      name: 'a failed reading',
      tab: { read: () => new HttpResponse(null, { status: 500 }) },
      text: "Couldn't read the changes",
      buttons: ['Try again', 'Change', 'Add another file…'],
    },
  ])('$name', async ({ tab, text, buttons }) => {
    renderTab(tab);
    expect(await screen.findByText(text)).toBeInTheDocument();
    // The renderer hides its content after a failed query, and the styles, which jsdom lacks, show it again.
    const shown = screen.queryAllByRole('button', { hidden: true });
    expect(shown.map(({ textContent }) => textContent)).toEqual(buttons);
  });

  // Catches: a list that stays as it was after the agent has written a file, or is read again for the history's calls.
  it('is read again when a call that may change files ends in the conversation', async () => {
    const written = (seq: number) =>
      historyEntry({
        seq,
        kind: 'tool_result',
        content: {
          callId: `c${seq}`,
          tool: 'plugin__project_folder__write_file',
          server: null,
          args: {},
          outcome: 'success',
          text: null,
        },
      });

    let entries = [written(1)];

    const feed = createFeedStore({
      source: { kind: 'thread', threadId: 't1' },
      // The store's only call here is the read of the view.
      api: {
        getConversation: () => Promise.resolve(conversationView({ entries })),
      } as unknown as ThreadsApiClient,
      announcer: silentAnnouncer,
      logger: silentLogger,
    });

    const { reads } = renderTab({ feed });
    await rowOf('totals.csv');
    await act(() => feed.load());
    expect(reads).toHaveLength(1);

    entries = [written(1), written(2)];
    await act(() => feed.load());
    await waitFor(() => expect(reads).toHaveLength(2));
  });
});
