import { describe, expect, it } from 'vitest';
import { render, screen } from '@/test/render';
import { server } from '@/test/msw-server';
import { ShellServicesProvider } from '@/test/shell-services';
import { AppPreview } from './app-preview';

const PROGRAM = [
  'root = App("Tasks", [list, add, errors])',
  'tasks = Query("store_list", {collection: "tasks"})',
  'list = RecordList("tasks", tasks, ["title"], "done")',
  '$title = ""',
  'save = Mutation("store_create", {collection: "tasks", data: {title: $title}})',
  'add = Form([TextField("Title", $title)], Button("Add", Action([@Run(save), @Run(tasks)])))',
  'logs = Query("mcp__logs__search", {query: "error"})',
  'errors = Metrics([{label: "Lines", value: logs.count}])',
].join('\n');

// The preview of a program being written runs none of its calls.
// Catches an old card in the feed fetching the app's data or a preview's button writing a record.
describe('AppPreview', () => {
  it('draws a program with queries and a mutation without a request to the app routes', async () => {
    const requested: string[] = [];
    const record = ({ request }: { request: Request }) => {
      requested.push(new URL(request.url).pathname);
    };
    server.events.on('request:start', record);

    render(
      <ShellServicesProvider>
        <AppPreview source={{ program: PROGRAM }} />
      </ShellServicesProvider>,
    );

    const add = await screen.findByRole('button', {
      name: 'Add',
      hidden: true,
    });
    await new Promise((resolve) => setTimeout(resolve, 50));
    server.events.removeListener('request:start', record);
    expect(add).toBeDisabled();
    expect(requested.filter((path) => path.startsWith('/api/apps'))).toEqual(
      [],
    );
  });
});
