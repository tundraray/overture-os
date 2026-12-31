import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it, vi } from 'vitest';

import {
  ActionCallBodySchema,
  type ActionCallBody,
  type PluginActions,
} from '@overture-os/contracts';

import {
  render,
  screen,
  server,
  ShellServicesProvider,
  waitFor,
} from '../../test-support';

import type { AppRecord } from './app-read';
import { AppView } from './app-view';

const PROGRAM = [
  'root = App("Tasks", [list, add])',
  'tasks = Query("store_list", {collection: "tasks"})',
  'list = RecordList("tasks", tasks, ["title"], "done")',
  '$title = ""',
  'save = Mutation("store_create", {collection: "tasks", data: {title: $title}})',
  'add = Form([TextField("Title", $title)], Button("Add", Action([@Run(save), @Run(tasks)])))',
].join('\n');

const COLLEAGUES_APP: AppRecord = {
  id: 'app-1',
  kind: 'app',
  name: 'Task board',
  description: '',
  version: 3,
  updatedAt: '2026-12-13T10:00:00.000Z',
  offerInChat: false,
  builtinKey: null,
  mine: false,
  author: { id: 'user-2', name: 'Anna Smith', disabled: false },
  audience: { roles: [] },
  plugin: null,
  enabled: null,
  composition: null,
  missingRights: [],
  canEdit: false,
  canShare: false,
  canDelete: false,
  content: { program: PROGRAM, functions: [], actions: [] },
  consented: false,
};

// A colleague's app makes no call of its own before the viewer consents to its version.
// Catches the body mounted under the consent screen, sending the app's data out without consent.
describe('AppView', () => {
  it("shows the consent screen for a colleague's app without a request to the app routes", async () => {
    const requested: string[] = [];

    const record = ({ request }: { request: Request }) => {
      requested.push(new URL(request.url).pathname);
    };

    server.events.on('request:start', record);

    render(
      <ShellServicesProvider>
        <AppView
          record={COLLEAGUES_APP}
          plugin={null}
          onUnavailable={() => {}}
          toChat={null}
          toField={() => {}}
        />
      </ShellServicesProvider>,
    );

    expect(
      await screen.findByRole('heading', { name: 'Task board' }),
    ).toBeInTheDocument();

    await new Promise((resolve) => setTimeout(resolve, 50));
    server.events.removeListener('request:start', record);
    expect(screen.queryByRole('button', { name: 'Add' })).toBeNull();

    expect(requested.filter((path) => path.startsWith('/api/apps'))).toEqual(
      [],
    );
  });
});

const RECOUNT_PROGRAM = [
  'root = App("Errors", [count, recountButton, refreshButton])',
  'errors = Query("errorsByService", {hours: 24}, {total: "0"})',
  'count = Metrics([{label: "Total", value: errors.total}])',
  'recount = Mutation("errorsByService", {hours: 24})',
  'recountButton = Button("Recount", Action([@Run(recount), @ToAssistant("Explain the errors")]))',
  'refreshButton = Button("Refresh", Action([@Run(errors)]))',
].join('\n');

const functionFailed = () =>
  HttpResponse.json(
    {
      statusCode: 422,
      message: 'Function failed',
      errorCode: 'APP_FUNCTION_FAILED',
      reason: 'exception',
      text: 'x is undefined',
      timeoutSeconds: 10,
    },
    { status: 422 },
  );

const RECOUNT_FIX =
  'Fix the app “Task board”.\n\nPlace: program statement recount, call errorsByService.\nError:\n> x is undefined';

// The renderer does not tell a button that its function failed. Catches the button taking the outcome of a block's
// query to the same function that runs beside it, or sending its message after the failure; and a colleague offered
// a fix of an app that is not theirs.
describe("AppView: a button's function fails while a block's query to it succeeds", () => {
  it.each([
    { viewer: 'the owner', mine: true, messages: [[RECOUNT_FIX]] },
    { viewer: 'a colleague', mine: false, messages: [] },
  ])('$viewer sees the failure', async ({ mine, messages }) => {
    const user = userEvent.setup();
    const toChat = vi.fn(() => Promise.resolve());
    const toField = vi.fn();
    const recounted = Promise.withResolvers<void>();
    // In the order the calls arrive: the block's first read, the button's function, the block's second read.
    let calls = 0;

    server.use(
      http.post('/api/apps/app-1/code/errorsByService', async () => {
        calls += 1;
        if (calls === 1) return HttpResponse.json({ value: { total: '5' } });
        if (calls === 3) return HttpResponse.json({ value: { total: '7' } });

        await recounted.promise;
        return functionFailed();
      }),
    );

    render(
      <ShellServicesProvider>
        <AppView
          record={{
            ...COLLEAGUES_APP,
            mine,
            consented: true,
            content: { program: RECOUNT_PROGRAM, functions: [], actions: [] },
          }}
          plugin={null}
          onUnavailable={() => {}}
          toChat={toChat}
          toField={toField}
        />
      </ShellServicesProvider>,
    );

    expect(await screen.findByText('5')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Recount' }));
    await waitFor(() => expect(calls).toBe(2));
    await user.click(screen.getByRole('button', { name: 'Refresh' }));
    expect(await screen.findByText('7')).toBeInTheDocument();
    recounted.resolve();

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Not done: x is undefined',
    );

    expect(screen.getByText('7')).toBeInTheDocument();
    expect(toChat).not.toHaveBeenCalled();
    expect(screen.queryByRole('group', { name: /Decision needed/ })).toBeNull();
    const buttons = screen.queryAllByRole('button', { name: 'Fix in chat' });
    expect(buttons).toHaveLength(messages.length);
    for (const button of buttons) await user.click(button);
    expect(toField.mock.calls).toEqual(messages);
  });
});

const SAVE_THEN_RECOUNT_PROGRAM = [
  'root = App("Tasks", [add])',
  '$title = ""',
  'save = Mutation("store_create", {collection: "tasks", data: {title: $title}})',
  'recount = Mutation("errorsByService", {hours: 24})',
  'add = Form([TextField("Title", $title)], Button("Add", Action([@Run(save), @Run(recount)])))',
].join('\n');

// Catches a form that keeps a record it has saved, so a second press saves it again.
describe('AppView: a form saves a record and the function after it fails', () => {
  it('clears the field and keeps the error', async () => {
    const user = userEvent.setup();

    server.use(
      http.post('/api/apps/app-1/collections/tasks', () =>
        HttpResponse.json({
          id: 'task-1',
          createdAt: '2026-12-13T10:00:00.000Z',
          updatedAt: '2026-12-13T10:00:00.000Z',
          title: 'Buy milk',
        }),
      ),
      http.post('/api/apps/app-1/code/errorsByService', functionFailed),
    );

    render(
      <ShellServicesProvider>
        <AppView
          record={{
            ...COLLEAGUES_APP,
            mine: true,
            consented: true,
            content: {
              program: SAVE_THEN_RECOUNT_PROGRAM,
              functions: [],
              actions: [],
            },
          }}
          plugin={null}
          onUnavailable={() => {}}
          toChat={null}
          toField={() => {}}
        />
      </ShellServicesProvider>,
    );

    const title = await screen.findByRole('textbox', { name: /Title/ });
    await user.type(title, 'Buy milk');
    expect(title).toHaveValue('Buy milk');

    await user.click(screen.getByRole('button', { name: 'Add' }));

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Not done: x is undefined',
    );

    await waitFor(() => expect(title).toHaveValue(''));
    expect(screen.getByRole('alert')).toBeInTheDocument();
  });
});

const NOTES_PROGRAM = [
  'root = App("Notes", [count, addButton])',
  'notes = Query("notes", {}, {total: "0"})',
  'count = Metrics([{label: "Total", value: notes.total}])',
  'add = Mutation("notes", {text: "Buy milk"})',
  'addButton = Button("Add", Action([@Run(add), @Run(notes)]))',
].join('\n');

const NOTES_PLUGIN: PluginActions = {
  pluginId: 'plugin-1',
  key: 'project_folder',
  name: 'Project folder',
  enabled: true,
  appId: 'app-1',
  tab: true,
  actions: [
    {
      name: 'notes',
      title: 'Notes',
      description: '',
      inputs: [],
      changes: true,
    },
  ],
};

const renderPlugin = (threadId: string | null): { reads: unknown[] } => {
  const reads: unknown[] = [];

  server.use(
    http.post('/api/apps/app-1/code/notes', async ({ request }) => {
      reads.push(await request.json());
      return HttpResponse.json({ value: { total: String(reads.length) } });
    }),
  );

  render(
    <ShellServicesProvider>
      <AppView
        record={{
          ...COLLEAGUES_APP,
          plugin: {
            id: 'plugin-1',
            name: 'Project folder',
            key: 'project_folder',
          },
          consented: true,
          content: { program: NOTES_PROGRAM, functions: [], actions: [] },
        }}
        plugin={{
          actions: NOTES_PLUGIN,
          place: threadId === null ? {} : { threadId },
          projectId: null,
        }}
        onUnavailable={() => {}}
        toChat={null}
        toField={() => {}}
      />
    </ShellServicesProvider>,
  );

  return { reads };
};

// A Query and a Mutation of one name reach the client alike. Catches a button that reads instead of running its
// action, a query of the screen that runs one, and an end of the press that its button does not show.
describe("AppView: a button of a shipped plugin's app", () => {
  it.each([
    {
      name: 'done',
      answer: () => HttpResponse.json({ value: { id: 1 } }),
      shown: null,
      readsAfter: 2,
    },
    {
      name: 'refused',
      answer: () =>
        HttpResponse.json(
          { statusCode: 409, message: 'Off', errorCode: 'PLUGIN_OFF' },
          { status: 409 },
        ),
      shown: 'Not done: The plugin is off.',
      readsAfter: 1,
    },
  ])('runs the action: $name', async ({ answer, shown, readsAfter }) => {
    const user = userEvent.setup();
    const presses: ActionCallBody[] = [];

    server.use(
      http.post('/api/threads/t1/actions', async ({ request }) => {
        presses.push(ActionCallBodySchema.parse(await request.json()));
        return answer();
      }),
    );

    const { reads } = renderPlugin('t1');
    expect(await screen.findByText('1')).toBeInTheDocument();
    expect(reads).toEqual([{ args: {}, threadId: 't1' }]);

    await user.click(screen.getByRole('button', { name: 'Add' }));

    if (shown !== null) {
      expect(await screen.findByText(shown)).toBeInTheDocument();
    }

    await waitFor(() => expect(reads).toHaveLength(readsAfter));

    expect(presses).toEqual([
      {
        plugin: 'project_folder',
        action: 'notes',
        args: { text: 'Buy milk' },
      },
    ]);

    const button = screen.getByRole('button', { name: 'Add' });

    await waitFor(() =>
      expect(button).toHaveAttribute('aria-disabled', 'false'),
    );

    expect(button).toHaveFocus();
  });

  it('asks for a conversation in a new chat', async () => {
    const user = userEvent.setup();
    const { reads } = renderPlugin(null);
    const button = await screen.findByRole('button', { name: 'Add' });

    await waitFor(() =>
      expect(button).toHaveAccessibleDescription('Start a chat first'),
    );

    button.focus();
    expect(button).toHaveFocus();
    // A press would ask an undeclared route or read the screen again.
    await user.keyboard('{Enter}');
    expect(button).toHaveAttribute('aria-disabled', 'true');
    expect(reads).toHaveLength(1);
  });
});
