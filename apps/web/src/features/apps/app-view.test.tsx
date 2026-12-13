import { describe, expect, it } from 'vitest';
import { render, screen } from '@/test/render';
import { server } from '@/test/msw-server';
import { ShellServicesProvider } from '@/test/shell-services';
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
  content: { program: PROGRAM, functions: [] },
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
          onUnavailable={() => {}}
          toChat={null}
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
