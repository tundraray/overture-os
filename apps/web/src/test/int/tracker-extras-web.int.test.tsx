import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';

import {
  TrackerTaskSummarySchema,
  TrackerTaskViewSchema,
  type TrackerTaskSummary,
  type TrackerTaskView,
} from '@overture-os/contracts';
import { fixtureId, threadList } from '@overture-os/contracts/testing';

import { deferred } from '@/test/fixtures';
import { server, threadListHandler } from '@/test/msw-server';
import { renderWithRuntime } from '@/test/render-with-runtime';

const API = 'http://api.test';
const TASK_ID = 'tk-1';
const AT = '2026-11-30T10:00:00.000Z';

function summary(
  fields: Partial<TrackerTaskSummary> &
    Pick<TrackerTaskSummary, 'id' | 'title'>,
): TrackerTaskSummary {
  return TrackerTaskSummarySchema.parse({
    status: 'todo',
    priority: 'none',
    dueDate: null,
    labels: [],
    parent: null,
    subtaskCounts: { done: 0, total: 0 },
    updatedAt: AT,
    state: null,
    ...fields,
  });
}

function taskView(fields: Partial<TrackerTaskView> = {}): TrackerTaskView {
  return TrackerTaskViewSchema.parse({
    id: TASK_ID,
    title: 'Prepare the release',
    description: '',
    status: 'todo',
    priority: 'none',
    dueDate: null,
    labels: [],
    parent: null,
    subtaskCounts: { done: 0, total: 0 },
    subtasks: [],
    createdAt: AT,
    updatedAt: AT,
    conversations: [],
    feed: [{ kind: 'created', at: AT }],
    forwardTo: null,
    ...fields,
  });
}

/** A refusal body as the API sends it. */
function refusal(statusCode: number, message: string, errorCode: string) {
  return HttpResponse.json(
    { statusCode, message, errorCode },
    { status: statusCode },
  );
}

/** The task screen's read, answered by `read` at every request. */
function serveTask(read: () => TrackerTaskView): { reads: () => number } {
  let reads = 0;
  server.use(
    threadListHandler(() => HttpResponse.json(threadList([]))),
    http.get(`${API}/api/tracker/tasks/${TASK_ID}`, () => {
      reads += 1;
      return HttpResponse.json(read());
    }),
  );
  return { reads: () => reads };
}

/** The innermost element that reads `text` whole: a refusal wraps the server's own words in an element of their own. */
function findWhole(text: string): Promise<HTMLElement> {
  return screen.findByText(
    (_, element) =>
      element?.textContent === text &&
      [...element.children].every((child) => child.textContent !== text),
  );
}

/** The shell's polite live region, where the announcer speaks. */
function announcer(): HTMLElement {
  const region = document.querySelector<HTMLElement>(
    'div[role="status"][aria-live="polite"]',
  );
  if (region === null) throw new Error('the shell announcer is not rendered');
  return region;
}

describe('tracker-extras web', () => {
  // 3 "a move a server refuses: 404 — the card goes with the notice that the task was deleted; any other refusal —
  //   the card is back in its column and the reason is shown".
  // Catches: (1) a refused move that leaves the card in the new column until a reload; (2) a card of a deleted task
  // that stays
  //   on the board, or is put back; (3) a 404 told as a generic failure, or another refusal without its reason; (4) a
  //   move that
  //   sends something other than the picked status.
  it('a move refused with 404 takes the card off with "deleted", another refusal puts it back with the reason', async () => {
    const user = userEvent.setup();
    const gone = summary({ id: 'tk-gone', title: 'Rotate the keys' });
    const kept = summary({ id: 'tk-kept', title: 'Renew the certificate' });
    let tasks = [gone, kept];
    const patches: unknown[] = [];
    window.localStorage.setItem(`aos_tracker_view:${fixtureId(1)}`, 'board');
    server.use(
      threadListHandler(() => HttpResponse.json(threadList([]))),
      http.get(`${API}/api/tracker/tasks`, ({ request }) => {
        expect(new URL(request.url).searchParams.get('status')).toBe('all');
        return HttpResponse.json({ tasks });
      }),
      http.patch(
        `${API}/api/tracker/tasks/:id`,
        async ({ request, params }) => {
          patches.push([params.id, await request.json()]);
          if (params.id === gone.id) {
            // Deleted in another tab meanwhile: the next read no longer has it
            tasks = [kept];
            return refusal(404, 'Task not found', 'TRACKER_TASK_NOT_FOUND');
          }
          return refusal(400, 'status is not allowed', 'VALIDATION_FAILED');
        },
      ),
    );
    renderWithRuntime({ pathname: '/tasks' });
    const todo = (): HTMLElement =>
      screen.getByRole('list', { name: /^To do\s*· \d+$/ });
    const card = (title: string): HTMLElement => {
      const link = within(todo()).getByRole('link', {
        name: new RegExp(`^${title}, To do`),
      });
      const item = link.closest('li');
      if (item === null) throw new Error(`no card of ${title}`);
      return item;
    };
    await screen.findByRole('list', { name: /^To do\s*· 2$/ });

    await user.click(
      within(card('Rotate the keys')).getByRole('button', {
        name: 'Status: To do',
      }),
    );
    await user.click(
      await screen.findByRole('menuitemradio', { name: 'In progress' }),
    );
    expect(
      await screen.findByText(
        'Task “Rotate the keys” was deleted — status not changed',
      ),
    ).toBeInTheDocument();
    await waitFor(() =>
      expect(
        screen.queryByRole('link', { name: /^Rotate the keys/ }),
      ).toBeNull(),
    );

    await user.click(
      within(card('Renew the certificate')).getByRole('button', {
        name: 'Status: To do',
      }),
    );
    await user.click(
      await screen.findByRole('menuitemradio', { name: 'Done' }),
    );
    expect(
      await findWhole("Couldn't move: status is not allowed"),
    ).toBeTruthy();
    await waitFor(() =>
      expect(
        within(screen.getByRole('list', { name: /^To do\s*· 1$/ })).getByRole(
          'link',
          { name: /^Renew the certificate, To do/ },
        ),
      ).toBeInTheDocument(),
    );
    expect(patches).toEqual([
      [gone.id, { status: 'in_progress' }],
      [kept.id, { status: 'done' }],
    ]);
  });

  // 3 "a label on the task screen leads to "Tasks" filtered by it; the address loses the parameter, × removes the
  //   filter and focus lands in "New task"".
  // Catches: (1) a link that does not carry the label; (2) a list read without the label, or no strip naming it; (3)
  // the parameter
  //   left in the address, so a reload keeps a filter the user removed; (4) × that keeps reading by the label, or
  //   leaves focus
  //   on a button that is gone.
  it('a label link opens "Tasks" filtered by it with the parameter taken off the address; × reads all and focuses "New task"', async () => {
    const user = userEvent.setup();
    serveTask(() => taskView({ labels: ['prod'] }));
    const labels: (string | null)[] = [];
    server.use(
      http.get(`${API}/api/tracker/tasks`, ({ request }) => {
        const label = new URL(request.url).searchParams.get('label');
        labels.push(label);
        return HttpResponse.json({
          tasks: [
            summary({
              id: 'tk-prod',
              title: 'Patch the gateway',
              labels: ['prod'],
            }),
            ...(label === null
              ? [summary({ id: 'tk-other', title: 'Order new laptops' })]
              : []),
          ],
        });
      }),
    );
    const view = renderWithRuntime({ pathname: `/tasks/${TASK_ID}` });

    await user.click(
      await screen.findByRole('link', { name: 'Tasks with label “prod”' }),
    );
    expect(view.router.push.mock.lastCall?.[0]).toBe('/tasks?label=prod');
    // What Next does with the push
    window.history.replaceState(null, '', '/tasks?label=prod');
    view.setPathname('/tasks');

    const remove = await screen.findByRole('button', {
      name: 'Remove the filter by the label “prod”',
    });
    expect(
      await screen.findByRole('link', { name: /^Patch the gateway/ }),
    ).toBeInTheDocument();
    expect(window.location.search).toBe('');
    expect(labels).toEqual(['prod']);

    await user.click(remove);
    expect(
      await screen.findByRole('link', { name: /^Order new laptops/ }),
    ).toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: 'New task' })).toHaveFocus();
    expect(
      screen.queryByRole('button', { name: /^Remove the filter by the label/ }),
    ).toBeNull();
    expect(labels).toEqual(['prod', null]);
  });

  // 1 "Enter in "New subtask" creates a subtask of the task: it is the last row, the count follows, the creation is
  //   announced; a refusal keeps the typed text and shows the reason under the field".
  // Catches: (1) a create without `parentId`, so the "subtask" is a top-level task; (2) a screen not read again, so the
  // row and
  //   the count lag; (3) a refusal that loses the typed title or shows no reason.
  it('"New subtask" creates under the task — the row last, the count updated, announced; a refusal keeps the text and says why', async () => {
    const user = userEvent.setup();
    const first = summary({
      id: 'tk-s1',
      title: 'Freeze the branch',
      parent: { id: TASK_ID, title: 'Prepare the release' },
    });
    const second = summary({
      id: 'tk-s2',
      title: 'Write the runbook',
      parent: { id: TASK_ID, title: 'Prepare the release' },
    });
    let subtasks = [first];
    serveTask(() =>
      taskView({
        subtasks,
        subtaskCounts: { done: 0, total: subtasks.length },
      }),
    );
    const bodies: unknown[] = [];
    server.use(
      http.post(`${API}/api/tracker/tasks`, async ({ request }) => {
        bodies.push(await request.json());
        if (bodies.length === 1)
          return refusal(500, 'Database unavailable', 'INTERNAL_ERROR');
        subtasks = [first, second];
        return HttpResponse.json(
          taskView({
            id: second.id,
            title: second.title,
            parent: second.parent,
          }),
          { status: 201 },
        );
      }),
    );
    renderWithRuntime({ pathname: `/tasks/${TASK_ID}` });
    const field = await screen.findByRole('textbox', { name: 'New subtask' });
    expect(screen.getByText('0 of 1 done')).toBeInTheDocument();

    await user.type(field, 'Write the runbook{Enter}');
    expect(
      await findWhole("Couldn't create the subtask: Database unavailable"),
    ).toBeTruthy();
    expect(field).toHaveValue('Write the runbook');

    await user.type(field, '{Enter}');
    await waitFor(() => expect(field).toHaveValue(''));
    expect(await screen.findByText('0 of 2 done')).toBeInTheDocument();
    const rows = within(
      screen.getByRole('list', { name: 'Subtasks' }),
    ).getAllByRole('listitem');
    expect(rows.map((row) => row.textContent)).toEqual([
      expect.stringContaining('Freeze the branch'),
      expect.stringContaining('Write the runbook'),
    ]);
    await waitFor(() =>
      expect(announcer()).toHaveTextContent(
        'Subtask “Write the runbook” created',
      ),
    );
    expect(screen.queryByText(/^Couldn't create the subtask/)).toBeNull();
    expect(bodies).toEqual([
      { title: 'Write the runbook', description: '', parentId: TASK_ID },
      { title: 'Write the runbook', description: '', parentId: TASK_ID },
    ]);
  });

  it('a pending label survives a re-read and the next label builds on it; a refused priority goes back alone and its menu closed on the pick', async () => {
    const user = userEvent.setup();
    let saved = taskView({ labels: ['prod'] });
    const { reads } = serveTask(() => saved);
    const firstSave = deferred();
    const patches: unknown[] = [];
    server.use(
      http.patch(`${API}/api/tracker/tasks/${TASK_ID}`, async ({ request }) => {
        const body = (await request.json()) as Record<string, unknown>;
        patches.push(body);
        if ('priority' in body)
          return refusal(400, 'priority refused', 'VALIDATION_FAILED');
        if (patches.length === 1) await firstSave.promise;
        else saved = taskView({ labels: body.labels as string[] });
        return HttpResponse.json(saved);
      }),
    );
    const view = renderWithRuntime({ pathname: `/tasks/${TASK_ID}` });
    const labelLink = (label: string) =>
      screen.queryByRole('link', { name: `Tasks with label “${label}”` });
    await screen.findByRole('link', { name: 'Tasks with label “prod”' });
    await waitFor(() => expect(view.live.current()).toBeDefined());

    // The first label's save is held; a re-read of the old task lands meanwhile
    await user.click(screen.getByRole('button', { name: 'Label' }));
    const field = screen.getByRole('textbox', { name: 'New label' });
    await user.type(field, 'ops{Enter}');
    expect(labelLink('ops')).toBeInTheDocument();
    const before = reads();
    view.live.emit('ready', {});
    await waitFor(() => expect(reads()).toBe(before + 1));
    // Gives the read the time to reach the screen.
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(labelLink('ops')).toBeInTheDocument();

    // The next label is saved over the pending one
    await user.type(field, 'qa{Enter}');
    await waitFor(() => expect(patches).toHaveLength(2));

    // A priority pick closes its menu; the refusal takes back the priority only
    await user.click(screen.getByRole('button', { name: 'Priority: None' }));
    await user.click(
      await screen.findByRole('menuitemradio', { name: 'High' }),
    );
    expect(screen.queryByRole('menu')).toBeNull();
    expect(await findWhole("Couldn't save: priority refused")).toBeTruthy();
    expect(
      await screen.findByRole('button', { name: 'Priority: None' }),
    ).toBeInTheDocument();
    expect(labelLink('ops')).toBeInTheDocument();
    expect(labelLink('qa')).toBeInTheDocument();

    firstSave.resolve();
    await waitFor(() => expect(reads()).toBeGreaterThan(before + 2));
    expect(labelLink('prod')).toBeInTheDocument();
    expect(labelLink('ops')).toBeInTheDocument();
    expect(labelLink('qa')).toBeInTheDocument();
    expect(patches).toEqual([
      { labels: ['prod', 'ops'] },
      { labels: ['prod', 'ops', 'qa'] },
      { priority: 'high' },
    ]);
  });
});
