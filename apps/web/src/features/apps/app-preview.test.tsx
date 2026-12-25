import { describe, expect, it, vi } from 'vitest';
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

  // Catches a chart or a heatmap failing on a row that is empty or not written whole yet.
  it.each([
    ['Chart("Sales", "bar", null, ["Income"], ', 'img'],
    ['Heatmap("Sales", null, ["Income"], ', 'table'],
  ])('draws %s with the rows written so far', (component, role) => {
    const failed = vi.spyOn(console, 'error');
    for (const row of [
      '{',
      '{label: "Feb"',
      '{label: "Feb", values: ',
      'null',
    ]) {
      const { unmount } = render(
        <ShellServicesProvider>
          <AppPreview
            source={{
              program: `root = App("Sales", [${component}[{label: "Jan", values: [12]}, ${row}`,
            }}
          />
        </ShellServicesProvider>,
      );
      expect(screen.getByRole(role, { hidden: true })).toHaveTextContent('Jan');
      unmount();
    }
    expect(failed).not.toHaveBeenCalled();
    failed.mockRestore();
  });
});
