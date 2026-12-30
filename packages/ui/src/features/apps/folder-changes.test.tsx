import {
  ActionCallBodySchema,
  ActionCallViewSchema,
  type ActionCallBody,
  type PluginActions,
  type ToolRefusalReason,
} from '@overture-os/contracts';
import { conversationView, historyEntry } from '@overture-os/contracts/testing';
import { createFeedStore, type ThreadsApiClient } from '@overture-os/client';
import { silentAnnouncer } from '@overture-os/client/testing';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import type { ProjectFileChoice, ProjectsOnComputer } from '../../app-platform';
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
      availability: { available: true },
    },
  ],
};

const CHANGES = {
  repository: true,
  files: [
    { path: 'totals.csv', status: 'modified' },
    { path: 'old.csv', status: 'deleted' },
  ],
  more: 0,
};

const unavailable = (reason: ToolRefusalReason, detail?: string) =>
  HttpResponse.json(
    {
      statusCode: 409,
      message: 'Action unavailable',
      errorCode: 'ACTION_UNAVAILABLE',
      reason,
      detail,
    },
    { status: 409 },
  );

/** The tab of the conversation `t1` in a project, in the app's window on a computer with the project's folder. */
function renderTab({
  read = () => HttpResponse.json({ value: CHANGES }),
  addError = null,
  picked = { status: 'cancelled' },
  place = { threadId: 't1' },
  projectId = 'p1',
  desktop = true,
  feed = null,
}: {
  read?: () => Response;
  /** Why adding a file fails; `null` — it is added. */
  addError?: string | null;
  picked?: ProjectFileChoice;
  desktop?: boolean;
  feed?: Parameters<typeof FeedProvider>[0]['feed'];
} & Partial<Pick<OpenPlugin, 'place' | 'projectId'>> = {}) {
  const reads: unknown[] = [];
  const presses: ActionCallBody[] = [];
  server.use(
    http.post('/api/apps/app-1/code/list_changes', async ({ request }) => {
      reads.push(await request.json());
      return read();
    }),
    http.post('/api/threads/t1/actions', async ({ request }) => {
      const body = ActionCallBodySchema.parse(await request.json());
      presses.push(body);
      const call = {
        callId: body.callId,
        tool: 'plugin__project_folder__add_file',
        server: null,
        args: body.args,
      };
      return HttpResponse.json(
        ActionCallViewSchema.parse({
          call: { ...call, state: 'done' },
          result: historyEntry({
            seq: 2,
            kind: 'tool_result',
            content: {
              ...call,
              outcome: addError === null ? 'success' : 'tool_error',
              text: addError,
            },
          }),
        }),
      );
    }),
  );
  const projectsOnComputer: ProjectsOnComputer = {
    read: () => Promise.resolve({ folder: 'D:\\Work\\Reports', sidebar: {} }),
    chooseFolder: () => Promise.resolve(null),
    chooseFile: () => Promise.resolve(picked),
    saveSidebar: () => Promise.resolve(),
  };
  render(
    <TestAppPlatform overrides={desktop ? { projectsOnComputer } : {}}>
      <ShellServicesProvider>
        <FeedProvider feed={feed}>
          <AppView
            record={FOLDER_APP}
            plugin={{ actions: ACTIONS, place, projectId, reload: () => {} }}
            onUnavailable={() => {}}
            toChat={null}
            toField={() => {}}
          />
        </FeedProvider>
      </ShellServicesProvider>
    </TestAppPlatform>,
  );
  return { reads, presses };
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
  // file offered, the focus lost with the button.
  it('adds a changed file and offers it again once the list is read anew', async () => {
    const user = userEvent.setup();
    const { reads, presses } = renderTab();
    const row = within(await rowOf('totals.csv'));
    expect(
      within(await rowOf('old.csv')).queryByRole('button'),
    ).not.toBeInTheDocument();

    await user.click(
      row.getByRole('button', { name: 'Add to chat: totals.csv' }),
    );
    const added = await row.findByText('In chat');
    expect(added).toHaveFocus();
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
      shown: /^In chat$/,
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

  // Catches: a wrong reason in place of the list, or no way out of it.
  it.each<{
    name: string;
    tab: Parameters<typeof renderTab>[0];
    text: string;
    buttons: string[];
  }>([
    {
      name: 'nothing changed',
      tab: {
        read: () =>
          HttpResponse.json({ value: { ...CHANGES, files: [], more: 0 } }),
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
      name: 'no git on the computer',
      tab: { read: () => unavailable('program_missing', 'git') },
      text: 'git was not found',
      buttons: ['Try again', 'Add another file…'],
    },
    {
      name: 'no folder chosen',
      tab: { read: () => unavailable('folder_not_chosen') },
      text: 'Choose the project folder',
      buttons: ['Choose folder'],
    },
    {
      name: 'a conversation outside projects',
      tab: { read: () => unavailable('folder_not_chosen'), projectId: null },
      text: 'This chat has no project, so there is no folder',
      buttons: [],
    },
    {
      name: 'the folder does not open',
      tab: { read: () => unavailable('folder_unavailable') },
      text: 'The project folder is unavailable',
      buttons: ['Change'],
    },
    {
      name: 'Web',
      tab: { read: () => unavailable('desktop_required'), desktop: false },
      text: "The folder's files are visible in Desktop",
      buttons: [],
    },
    {
      name: 'another computer',
      tab: { read: () => unavailable('other_desktop') },
      text: 'Available on the computer where the work started',
      buttons: ['Try again'],
    },
    {
      name: 'a failed reading',
      tab: { read: () => new HttpResponse(null, { status: 500 }) },
      text: "Couldn't read the changes",
      buttons: ['Try again'],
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
