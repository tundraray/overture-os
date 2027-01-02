import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { useState } from 'react';
import { expect, it, vi } from 'vitest';

import {
  NEW_THREAD_TARGET,
  projectPath,
  type PanelTab,
} from '@overture-os/client';
import type { ProjectView } from '@overture-os/contracts';
import { currentUser, threadSummary } from '@overture-os/contracts/testing';

import { SidebarProvider } from '../../elements/sidebar';
import { TooltipProvider } from '../../elements/tooltip';
import type { CliOnComputer } from '../../lib';
import { PageHeaderSlotProvider } from '../../shared/page-header';
import {
  act,
  createTestLiveSource,
  createTestShellServices,
  render,
  screen,
  server,
  waitFor,
} from '../../test-support';
import { TestAppPlatform } from '../../testing/app-platform';
import { cliOnComputer } from '../../testing/computer';

import { ChatRuntimeProvider } from './chat-runtime-provider';
import { MainView } from './main-view';

const P1 = '3f0f7b1c-7d0b-4a55-9a55-0d6f1a2b3c41';
const P2 = '3f0f7b1c-7d0b-4a55-9a55-0d6f1a2b3c42';
const CREATED = '3f0f7b1c-7d0b-4a55-9a55-0d6f1a2b3c43';

const project = (id: string): ProjectView => ({
  id,
  name: `Project ${id.slice(-1)}`,
  owner: { id: currentUser().id, name: currentUser().name },
  preferences: {},
  threads: [],
  documents: [],
});

const serverError = () =>
  HttpResponse.json({ statusCode: 500, message: 'Failed' }, { status: 500 });

/**
 * The main area over the shell's real runtime and stores; `at` goes to a page. `answer` — what the server says to a
 * message, a server error by default; `removed` — the conversations the page asked the server to delete; `computer` —
 * the CLIs of the Desktop app.
 */
function openMainArea(
  start: string,
  created: Promise<void> = Promise.resolve(),
  answer: () => Response = serverError,
  computer?: CliOnComputer,
) {
  const sent = vi.fn();
  const removed: unknown[] = [];

  server.use(
    http.get('/api/threads', () =>
      HttpResponse.json({ threads: [], nextCursor: null }),
    ),
    http.get('/api/projects', () => HttpResponse.json({ projects: [] })),
    http.get('/api/projects/:id', ({ params }) =>
      HttpResponse.json(project(String(params['id']))),
    ),
    http.post('/api/threads', async () => {
      await created;
      return HttpResponse.json(threadSummary({ id: CREATED, title: null }), {
        status: 201,
      });
    }),
    http.post('/api/threads/:id/messages', async ({ request }) => {
      sent(await request.json());
      return answer();
    }),
    http.delete('/api/threads/:id', ({ params }) => {
      removed.push(params['id']);
      return new HttpResponse(null, { status: 204 });
    }),
  );

  createTestLiveSource();
  const services = createTestShellServices(computer);

  services.currentUser.load();
  let go: (path: string) => void = () => undefined;
  let path = start;

  function Page() {
    const [current, setPath] = useState(start);

    go = (next) => {
      path = next;
      setPath(next);
    };

    return (
      <TestAppPlatform
        overrides={{
          usePath: () => current,
          address: () => path,
          navigate: go,
          replaceAddress: go,
          cliOnComputer: computer,
        }}
      >
        <SidebarProvider>
          <TooltipProvider>
            <ChatRuntimeProvider services={services}>
              <PageHeaderSlotProvider>
                <MainView />
              </PageHeaderSlotProvider>
            </ChatRuntimeProvider>
          </TooltipProvider>
        </SidebarProvider>
      </TestAppPlatform>
    );
  }

  render(<Page />);
  return {
    services,
    sent,
    removed,
    at: (next: string) => waitFor(() => go(next)),
    path: () => path,
  };
}

const field = () => screen.findByRole('textbox', { name: 'Message' });

const holds = (text: string) =>
  waitFor(async () => expect(await field()).toHaveValue(text));

// Catches: the text of one new chat shown in another, and a project's first message sent without its project.
it('each project and "New chat" keep their own text, and a project page starts its conversation in the project', async () => {
  const user = userEvent.setup();
  const { sent, at, path } = openMainArea(projectPath(P1));
  await screen.findByText(/^No chats yet/);

  await user.type(await field(), 'for one');
  await at('/');
  await holds('');
  await user.type(await field(), 'ordinary');
  await at(projectPath(P2));
  await holds('');
  await user.type(await field(), 'for two');
  await at('/');
  await holds('ordinary');
  await at(projectPath(P1));
  await holds('for one');

  await screen.findByText(/^No chats yet/);
  await user.type(await field(), '{Enter}');

  await waitFor(() =>
    expect(sent).toHaveBeenCalledWith(
      expect.objectContaining({ text: 'for one', projectId: P1 }),
    ),
  );

  // The server took nothing: the text is back on the project's page, and nowhere else.
  await holds('for one');
  expect(path()).toBe(projectPath(P1));
  await at('/');
  await holds('ordinary');
});

const REPORT = '3f0f7b1c-7d0b-4a55-9a55-0d6f1a2b3c51';
const NOTES = '3f0f7b1c-7d0b-4a55-9a55-0d6f1a2b3c52';

const fileTab = (fileId: string): PanelTab => ({
  kind: 'file',
  fileId,
  threadId: CREATED,
  name: 'report.csv',
});

// Catches: the answer to a page's first message clearing what was typed meanwhile in another new chat, or the message
// going with the file opened after it was sent.
it('a page left while its conversation is created sends what stood in it and leaves the other draft alone', async () => {
  const user = userEvent.setup();
  const created = Promise.withResolvers<void>();
  const { sent, at, services } = openMainArea(projectPath(P1), created.promise);
  const { panel } = services;
  await screen.findByText(/^No chats yet/);
  panel.show(`project:${P1}`);
  panel.open(null, fileTab(REPORT));
  await user.type(await field(), 'for one{Enter}');
  await holds('');

  await at('/');
  panel.show(NEW_THREAD_TARGET);
  panel.open(null, fileTab(NOTES));
  await user.type(await field(), 'ordinary');
  created.resolve();

  await waitFor(() =>
    expect(sent).toHaveBeenCalledWith(
      expect.objectContaining({
        text: 'for one',
        screen: { kind: 'file', fileId: REPORT },
      }),
    ),
  );

  await holds('ordinary');
  await at(projectPath(P1));
  await holds('for one');
  await at('/');
  await holds('ordinary');
});

// Catches: a message typed or a suggestion chosen on one page sent into the conversation another page is still creating.
it('while one project creates its conversation, a message written elsewhere waits in its field', async () => {
  const user = userEvent.setup();
  const created = Promise.withResolvers<void>();
  const { sent, at } = openMainArea(projectPath(P1), created.promise);
  await screen.findByText(/^No chats yet/);
  await user.type(await field(), 'for one{Enter}');
  await holds('');

  await at('/');

  await user.click(
    await screen.findByRole('button', { name: /^Draft a meeting plan/ }),
  );

  await user.type(await field(), 'ordinary{Enter}');
  await holds('ordinary');
  created.resolve();

  await waitFor(() =>
    expect(sent).toHaveBeenCalledWith(
      expect.objectContaining({ text: 'for one' }),
    ),
  );

  expect(sent).toHaveBeenCalledTimes(1);
  await holds('ordinary');
});

// Catches: a delete of a conversation the server never had; a conversation the server did save left in the list with its
// message back in the field, to be sent and paid for twice.
it.each([
  {
    row: 'refused',
    answer: () =>
      HttpResponse.json(
        { statusCode: 409, message: 'Refused' },
        { status: 409 },
      ),
    deleted: [],
  },
  { row: 'no answer came', answer: () => Response.error(), deleted: [CREATED] },
  { row: 'server error', answer: serverError, deleted: [CREATED] },
])(
  'a first message that did not go returns; the conversation is deleted on the server only when it may have been saved: $row',
  async ({ answer, deleted }) => {
    const user = userEvent.setup();
    const { sent, removed } = openMainArea('/', undefined, answer);

    await user.type(await field(), 'hello{Enter}');
    await waitFor(() => expect(sent).toHaveBeenCalledOnce());
    await holds('hello');
    // A delete that must not come has had its time.
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(removed).toEqual(deleted);
  },
);

it('a first message whose file did not upload is not sent, and nothing is deleted on the server', async () => {
  const user = userEvent.setup();
  const { sent, removed, services } = openMainArea('/');
  const upload = Promise.withResolvers<never>();
  upload.promise.catch(() => undefined);
  await field();

  services.composerSeed.addFiles(NEW_THREAD_TARGET, [
    {
      key: 'file-1',
      file: new File(['a'], 'a.txt', { type: 'text/plain' }),
      upload: new AbortController(),
      outcome: upload.promise,
      status: 'uploading',
      progress: 0,
    },
  ]);

  await user.type(await field(), 'hello{Enter}');
  await holds('');
  upload.reject(new Error('lost'));
  await holds('hello');
  await new Promise((resolve) => setTimeout(resolve, 50));
  expect(sent).not.toHaveBeenCalled();
  expect(removed).toEqual([]);
});

// Catches: an empty conversation with a CLI left behind by a first message that had no folder to work in.
it('a first message for a CLI without a folder returns, and its conversation is gone', async () => {
  const user = userEvent.setup();

  const { sent, removed, services, path } = openMainArea(
    '/',
    undefined,
    undefined,
    cliOnComputer({
      status: 'ready',
      version: '0.180.0',
      account: null,
      models: [],
    }),
  );

  await field();

  act(() =>
    services.composerSeed.put(NEW_THREAD_TARGET, {
      cli: { cli: 'codex', id: REPORT, name: 'Codex' },
    }),
  );

  await user.type(await field(), 'hello{Enter}');

  await waitFor(() =>
    expect(services.status.getState().newThreadSendFailure).not.toBeNull(),
  );

  await holds('hello');
  await new Promise((resolve) => setTimeout(resolve, 50));
  expect(sent).not.toHaveBeenCalled();
  // The server has never had the conversation.
  expect(removed).toEqual([]);
  expect(path()).toBe('/');

  expect(
    services.composerSeed.getState().chips.get(NEW_THREAD_TARGET),
  ).toHaveLength(1);
});
