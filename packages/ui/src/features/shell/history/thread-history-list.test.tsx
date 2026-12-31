import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';

import { ThreadArchivedRequestSchema } from '@overture-os/contracts';
import { threadList, threadSummary } from '@overture-os/contracts/testing';

import { SidebarProvider } from '../../../elements/sidebar';
import { Toaster } from '../../../elements/toaster';
import { TooltipProvider } from '../../../elements/tooltip';
import {
  createTestLiveSource,
  createTestShellServices,
  render,
  screen,
  server,
  waitFor,
  within,
} from '../../../test-support';
import { TestAppPlatform } from '../../../testing/app-platform';
import { ChatRuntimeProvider } from '../chat-runtime-provider';

import { HistorySelectionProvider } from './history-selection';
import { SendToSelectedDialog } from './send-to-selected-dialog';
import { ThreadHistoryList } from './thread-history-list';

const HOUR_MS = 60 * 60 * 1000;

const chat = (id: string, title: string, hoursAgo: number) =>
  threadSummary({
    id,
    title,
    updatedAt: new Date(Date.now() - hoursAgo * HOUR_MS).toISOString(),
  });

const RELEASE = chat('a', 'Release plan', 0);
const REPORT = chat('b', 'Report', 1);
const NOTES = chat('c', 'Notes', 30);
const OLD = chat('d', 'Archive', 10_000);
const CHATS = [RELEASE, REPORT, NOTES, OLD];
const TITLES = ['Release plan', 'Report', 'Notes', 'Archive'];

const failed = () =>
  HttpResponse.json({ statusCode: 500, message: 'Failed' }, { status: 500 });

/** The first page of the list; a test that reads another one or changes a conversation answers for itself. */
const servePage = (nextCursor: string | null = null) =>
  http.get('/api/threads', () =>
    HttpResponse.json(threadList(CHATS, nextCursor)),
  );

/** The list of the sidebar over the shell's real runtime; a new `layout` draws the list anew, as the drawer does. */
async function openList() {
  createTestLiveSource();
  const services = createTestShellServices();

  const view = (layout: string) => (
    <TestAppPlatform>
      <TooltipProvider>
        <SidebarProvider>
          <ChatRuntimeProvider services={services}>
            <HistorySelectionProvider
              focusFallback={() => null}
              renderMessage={(props) => <SendToSelectedDialog {...props} />}
            >
              <nav key={layout} aria-label="Chat history">
                <ThreadHistoryList />
              </nav>
            </HistorySelectionProvider>
          </ChatRuntimeProvider>
          <Toaster />
        </SidebarProvider>
      </TooltipProvider>
    </TestAppPlatform>
  );

  const { rerender } = render(view('column'));
  await screen.findByRole('link', { name: 'Archive' });
  return { drawAs: (layout: string) => rerender(view(layout)) };
}

const titles = () =>
  screen.getAllByRole('link').map((link) => link.textContent);

describe('ThreadHistoryList — next page', () => {
  it('a failed page is told and keeps the loaded chats; «Retry» loads it', async () => {
    const user = userEvent.setup();
    let pages = 0;

    server.use(
      http.get('/api/threads', ({ request }) => {
        if (!new URL(request.url).searchParams.has('cursor')) {
          return HttpResponse.json(threadList(CHATS, 'page-2'));
        }

        pages += 1;
        return pages === 1
          ? failed()
          : HttpResponse.json(threadList([chat('e', 'First steps', 12_000)]));
      }),
    );

    await openList();
    await user.click(screen.getByRole('button', { name: /^Show more/ }));

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent("Couldn't load more chats");
    expect(titles()).toEqual(TITLES);
    expect(screen.queryByRole('button', { name: /^Show more/ })).toBeNull();

    const retry = screen.getByRole('button', { name: 'Retry' });
    expect(alert).not.toContainElement(retry);
    await user.click(retry);

    await screen.findByRole('link', { name: 'First steps' });
    expect(titles()).toEqual([...TITLES, 'First steps']);
  });
});

describe('ThreadHistoryList — keyboard', () => {
  it('↑/↓ move focus between thread links across group boundaries; Home/End jump to the first/last link', async () => {
    const user = userEvent.setup();
    server.use(servePage());
    await openList();
    const link = (name: string) => screen.getByRole('link', { name });

    link('Report').focus();
    await user.keyboard('{ArrowDown}');
    expect(link('Notes')).toHaveFocus();
    await user.keyboard('{ArrowDown}');
    expect(link('Archive')).toHaveFocus();
    await user.keyboard('{ArrowDown}');
    expect(link('Archive')).toHaveFocus();
    await user.keyboard('{ArrowUp}');
    expect(link('Notes')).toHaveFocus();
    await user.keyboard('{ArrowUp}');
    expect(link('Report')).toHaveFocus();
    await user.keyboard('{End}');
    expect(link('Archive')).toHaveFocus();
    await user.keyboard('{Home}');
    expect(link('Release plan')).toHaveFocus();
    await user.keyboard('{ArrowUp}');
    expect(link('Release plan')).toHaveFocus();
  });
});

describe('ThreadHistoryList — deleting a thread that is not open', () => {
  it.each([
    {
      name: 'moves focus to the next link, across group boundaries',
      id: 'b',
      title: 'Report',
      focused: 'Notes',
    },
    {
      name: 'from the last link falls back to the previous one',
      id: 'd',
      title: 'Archive',
      focused: 'Notes',
    },
  ])(
    '«⋯» → «Delete» → «Delete» deletes the thread and $name',
    async ({ id, title, focused }) => {
      const user = userEvent.setup();
      const deleted: unknown[] = [];

      server.use(
        servePage(),
        http.delete('/api/threads/:id', ({ params }) => {
          deleted.push(params['id']);
          return new HttpResponse(null, { status: 204 });
        }),
      );

      await openList();

      await user.click(
        screen.getByRole('button', { name: `Actions for chat “${title}”` }),
      );

      await user.click(
        within(await screen.findByRole('menu')).getByRole('menuitem', {
          name: 'Delete',
        }),
      );

      const dialog = await screen.findByRole('alertdialog', {
        name: 'Delete chat?',
      });

      await user.click(within(dialog).getByRole('button', { name: 'Delete' }));

      await waitFor(() => expect(deleted).toEqual([id]));

      await waitFor(() =>
        expect(screen.getByRole('link', { name: focused })).toHaveFocus(),
      );

      expect(screen.queryByRole('link', { name: title })).toBeNull();
    },
  );
});

it('selects across groups and restores only the conversations that were archived', async () => {
  const user = userEvent.setup();
  const archived: unknown[] = [];
  const restored: unknown[] = [];

  server.use(
    servePage(),
    http.put('/api/threads/:id/archived', async ({ params, request }) => {
      if (params['id'] === REPORT.id) return failed();

      const body = await request.json();
      const { archived: toArchive } = ThreadArchivedRequestSchema.parse(body);
      (toArchive ? archived : restored).push(params['id']);
      return new HttpResponse(null, { status: 204 });
    }),
  );

  await openList();

  await user.keyboard('{Control>}');
  await user.click(screen.getByRole('link', { name: 'Release plan' }));
  await user.keyboard('{/Control}{Shift>}');
  await user.click(screen.getByRole('link', { name: 'Notes' }));
  await user.keyboard('{/Shift}');
  expect(screen.getByText('Selected: 3')).toBeInTheDocument();

  await user.click(screen.getByRole('button', { name: 'Archive' }));

  expect(
    await screen.findByText('2 conversations archived'),
  ).toBeInTheDocument();

  expect(
    screen.getByText("Couldn't change 1 conversation"),
  ).toBeInTheDocument();

  expect(archived).toEqual([RELEASE.id, NOTES.id]);

  await waitFor(() =>
    expect(screen.getByRole('link', { name: 'Report' })).toHaveFocus(),
  );

  expect(titles()).toEqual(['Report', 'Archive']);

  await user.click(screen.getByRole('button', { name: 'Restore' }));
  await waitFor(() => expect(restored).toEqual([RELEASE.id, NOTES.id]));
  await waitFor(() => expect(titles()).toEqual(TITLES));
});

it('keeps the message, recipients and selection when the sidebar changes layout', async () => {
  const user = userEvent.setup();
  server.use(servePage());
  const { drawAs } = await openList();

  await user.keyboard('{Control>}');
  await user.click(screen.getByRole('link', { name: 'Release plan' }));
  await user.click(screen.getByRole('link', { name: 'Notes' }));
  await user.keyboard('{/Control}');
  await user.click(screen.getByRole('button', { name: 'Send message' }));
  const field = screen.getByRole('textbox', { name: 'Message' });
  await user.type(field, 'Review the notes');
  const dialog = screen.getByRole('dialog');
  drawAs('drawer');
  expect(screen.getByRole('dialog')).toBe(dialog);
  expect(field).toHaveValue('Review the notes');
  expect(within(dialog).getByText('Release plan')).toBeInTheDocument();
  expect(within(dialog).getByText('Notes')).toBeInTheDocument();
  await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
  expect(await screen.findByText('Selected: 2')).toBeInTheDocument();
});
