import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest';

import type { SendMessageResponse } from '@overture-os/contracts';
import {
  fixtureId,
  recordSummary,
  threadList,
  threadSummary,
} from '@overture-os/contracts/testing';
import { createTestLiveSource } from '@overture-os/ui/testing';

import { conversationWithTurns } from '@/test/fixtures';
import { server } from '@/test/msw-server';
import { renderWithRuntime } from '@/test/render-with-runtime';
import { threadListHandler } from '@/test/web-handlers';

const API = 'http://api.test';

/** Records `METHOD /path` of every request the shell sends, in order. */
function recordRequests(): string[] {
  const requests: string[] = [];

  const record = ({ request }: { request: Request }) => {
    requests.push(`${request.method} ${new URL(request.url).pathname}`);
  };

  server.events.on('request:start', record);

  onTestFinished(() => {
    server.events.removeListener('request:start', record);
  });

  return requests;
}

afterEach(() => {
  vi.useRealTimers();
  window.history.replaceState(null, '', '/');
});

describe('Shell: new chat lifecycle', () => {
  // "When the first message is sent from /, the system shall replace the URL with /chat/<id> (id from POST /api/threads)
  //   without a reload and without a new page request."
  // 3 (merged into this test: the same first send): "When the first message of a new chat is sent, the system shall at
  // once
  //   show the new conversation first under «Today», active, as «New chat»." The sorting rule itself is proven by the
  //   unit
  //   group-threads.test.ts; here only the wiring «accepted message → ShellStatus activity → grouping» is asserted.
  // "The first message of a new conversation waits for the stream's `ready` with the new `watch` for at most 1 s", so
  // the first
  //   parts of the answer are not lost.
  // Design sequence: POST /api/threads → onThreadIdChange → history.replaceState → LiveStore.watch('thread:t-1') →
  // `ready`
  //   → POST /api/threads/t-1/messages { text } (202) → GET /api/threads/t-1/history
  // ROI: 9.0 | Business Value: 10 (thread persistence + addressable URL) | Frequency: 9 | Legal: false | Defect
  // Detection: 9
  // ROI: 7.2 | Business Value: 8 | Frequency: 9 | Legal: false | Defect Detection: 7 (local activity + grouping)
  // Behavior: on / type + Enter → POST /api/threads (201 {id:'t-1'}) while no source watches t-1 → the store opens the
  // source
  //   `/api/events?watch=thread%3At-1` → the test sends `ready` → POST /api/threads/t-1/messages with { text: 'Make a
  //   plan' };
  //   the re-read shows the answer «Done.»; window.history.replaceState called with '/chat/t-1'; router.push /
  //   router.replace
  //   not called; existing thread updated today 09:00 → after the send at 12:00 «Today» first link = «New chat»,
  //   aria-current="page"; tab title «New chat — Overture OS»
  // Fails when: the message is sent before the thread is created or before the stream watches it, carries another id,
  //   the URL changes via push/navigation or is not updated; the new item lands below older ones (grouping by stale
  //   server
  //   time only), is not active, or shows an empty title
  // @category: integration
  // @dependency: ChatRuntimeProvider, useThreadFeedRuntime, ThreadListAdapter.initialize, LiveStore (test source),
  // FeedStore,
  //   url-sync, ShellStatus.activityAt, groupThreads, ThreadHistoryItem, MSW
  // @complexity: high
  it('first send creates the thread, waits for the stream watching it, sends, replaces URL with /chat/t-1 and shows it first in «Today», active, as «New chat»', async () => {
    // Arrange
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-10-28T12:00:00+01:00'));
    window.history.replaceState(null, '', '/');
    const live = createTestLiveSource();
    const watchUrl = `${API}/api/events?watch=thread%3At-1`;

    const threadT1 = threadSummary({
      id: 't-1',
      title: null,
      updatedAt: '2026-10-28T11:00:00.000Z',
    });

    let readySent = false;
    let accepted = false;
    const sourcesAtCreate: string[][] = [];
    const atSend: { openUrl: string | undefined; ready: boolean }[] = [];
    const sendBodies: unknown[] = [];

    server.use(
      threadListHandler(() =>
        HttpResponse.json(
          threadList([
            threadSummary({
              id: 'old',
              title: 'Old conversation',
              updatedAt: '2026-10-28T08:00:00.000Z',
            }),
          ]),
        ),
      ),
      http.post(`${API}/api/threads`, () => {
        sourcesAtCreate.push(live.opened.map((source) => source.url));
        return HttpResponse.json(threadT1, { status: 201 });
      }),
      http.post(`${API}/api/threads/t-1/messages`, async ({ request }) => {
        atSend.push({ openUrl: live.current()?.url, ready: readySent });
        sendBodies.push(await request.json());
        accepted = true;
        const body: SendMessageResponse = { messageId: null };
        return HttpResponse.json(body, { status: 202 });
      }),
      http.get(`${API}/api/threads/t-1/history`, () =>
        // Before its first message the conversation does not exist: a read is 404, as on the server.
        accepted
          ? HttpResponse.json(
              conversationWithTurns(threadT1, ['Make a plan', 'Done.']),
            )
          : HttpResponse.json(
              {
                statusCode: 404,
                message: 'Thread not found',
                errorCode: 'THREAD_NOT_FOUND',
              },
              { status: 404 },
            ),
      ),
      http.get(`${API}/api/threads/t-1`, () =>
        HttpResponse.json(threadSummary({ id: 't-1', title: null })),
      ),
    );

    const requests = recordRequests();
    const replaceSpy = vi.spyOn(window.history, 'replaceState');
    const user = userEvent.setup();

    const { router, setPathname } = renderWithRuntime({
      pathname: '/',
      pointer: 'fine',
      liveSource: live,
    });

    const history = screen.getByRole('navigation', { name: 'Chat history' });
    await within(history).findByRole('link', { name: 'Old conversation' });

    // Act: send; the store opens the stream on the new thread and waits for its `ready`
    await user.type(
      screen.getByRole('textbox', { name: 'Message' }),
      'Make a plan',
    );

    await user.keyboard('{Enter}');
    await waitFor(() => expect(live.current()?.url).toBe(watchUrl));
    readySent = true;
    live.emit('ready', {});
    await screen.findByText('Done.');

    await waitFor(() =>
      expect(replaceSpy).toHaveBeenCalledWith(null, '', '/chat/t-1'),
    );

    setPathname('/chat/t-1');

    // Assert: create → the stream watches the new thread and is ready → send
    expect(requests.filter((entry) => entry.startsWith('POST '))).toEqual([
      'POST /api/threads',
      'POST /api/threads/t-1/messages',
    ]);

    expect(sourcesAtCreate).toHaveLength(1);
    expect(sourcesAtCreate[0]).not.toContain(watchUrl);
    expect(atSend).toEqual([{ openUrl: watchUrl, ready: true }]);

    expect(sendBodies).toEqual([
      { text: 'Make a plan', sendKey: expect.any(String) },
    ]);

    expect(router.push).not.toHaveBeenCalled();
    expect(router.replace).not.toHaveBeenCalled();

    // Assert
    const today = within(history).getByRole('heading', {
      level: 2,
      name: 'Today',
    });

    const todayList = within(history).getByRole('list', { name: 'Today' });

    await waitFor(() =>
      expect(within(todayList).getAllByRole('link')[0]).toHaveAttribute(
        'href',
        '/chat/t-1',
      ),
    );

    const [first, second] = within(todayList).getAllByRole('link');
    expect(today).toBeInTheDocument();
    expect(first.textContent).toMatch(/^New chat/);
    expect(first).toHaveAttribute('aria-current', 'page');
    expect(second).toHaveTextContent('Old conversation');
    expect(second).not.toHaveAttribute('aria-current');

    for (const label of ['Yesterday', 'Previous 7 days', 'Older']) {
      expect(
        within(history).queryByRole('heading', { level: 2, name: label }),
      ).toBeNull();
    }

    await waitFor(() => expect(document.title).toBe('New chat — Overture OS'));
  });

  // Defect: the conversation is created (POST /api/threads) before its first message is sent; when the server refused
  //   that message (409 `START_REFUSED`), the empty conversation stayed in the list.
  // Behavior: on / type + Enter → POST /api/threads (t-1) → POST /api/threads/t-1/messages answers 409; the server has no
  //   such conversation, so no DELETE is sent; the row is gone, no «Chat deleted» toast, the URL stays /, the new-chat composer holds the text
  //   with the refusal under it; sending again creates a conversation again (t-2).
  // Fails when: the empty conversation stays in the list, the cleanup shows the delete toast, the text or the notice is lost
  //   with the removed conversation, or the list item cannot create a conversation a second time
  // @category: core-functionality
  // @dependency: useThreadFeedRuntime, ThreadListAdapter (initialize, markUnsaved, delete), FeedStore.sendFailure,
  //   ShellStatus.newThreadSendFailure, Composer, url-sync, MSW
  // @complexity: high
  it('a refused first message removes the conversation just created, without a toast, and keeps the text and the refusal on the new chat', async () => {
    // Arrange: every first message is refused
    const TEXT = 'Make a plan';

    const REFUSAL =
      "The Haiku model isn't available to you — the chat didn't start";

    const live = createTestLiveSource();
    let created = 0;
    const deleteCalls: string[] = [];

    server.use(
      threadListHandler(() =>
        HttpResponse.json(
          threadList([threadSummary({ id: 'old', title: 'Old conversation' })]),
        ),
      ),
      http.post(`${API}/api/threads`, () => {
        created += 1;
        return HttpResponse.json(
          threadSummary({ id: `t-${created}`, title: null }),
          { status: 201 },
        );
      }),
      http.get(`${API}/api/threads/:id`, ({ params }) =>
        HttpResponse.json(
          threadSummary({ id: String(params.id), title: null }),
        ),
      ),
      http.post(`${API}/api/threads/:id/messages`, () =>
        HttpResponse.json(
          {
            statusCode: 409,
            message: 'Start refused',
            errorCode: 'START_REFUSED',
            reason: 'model_not_allowed',
            model: 'anthropic/claude-haiku-5-5',
          },
          { status: 409 },
        ),
      ),
      http.delete(`${API}/api/threads/:id`, ({ params }) => {
        deleteCalls.push(String(params.id));
        return new HttpResponse(null, { status: 404 });
      }),
    );

    const user = userEvent.setup();

    const { router, setPathname } = renderWithRuntime({
      pathname: '/',
      pointer: 'fine',
      liveSource: live,
    });

    const history = screen.getByRole('navigation', { name: 'Chat history' });
    await within(history).findByRole('link', { name: 'Old conversation' });

    const composer = (): HTMLElement =>
      screen.getByRole('textbox', { name: 'Message' });

    /**
     * Sends what the field holds as the first message of conversation `id`, which is refused. The pathname follows the
     * URL as Next does: `/chat/<id>` once the shell writes it, back to `/` once the shell leaves the removed one.
     */
    const sendRefusedFirstMessage = async (id: string): Promise<void> => {
      const watchUrl = `${API}/api/events?watch=thread%3A${id}`;
      router.replace.mockClear();
      await user.click(composer());
      await user.keyboard('{Enter}');
      await waitFor(() => expect(live.current()?.url).toBe(watchUrl));
      live.emit('ready', {});
      await waitFor(() => expect(window.location.pathname).toBe(`/chat/${id}`));
      setPathname(`/chat/${id}`);
      await waitFor(() => expect(router.replace).toHaveBeenLastCalledWith('/'));
      window.history.replaceState(null, '', '/');
      setPathname('/');
      await screen.findByText(REFUSAL);
    };

    // Act: the first message of a new conversation is refused
    await user.type(composer(), TEXT);
    await sendRefusedFirstMessage('t-1');

    // Assert: the empty conversation is gone without a toast; the new chat keeps the text and the refusal
    await waitFor(() =>
      expect(
        within(history)
          .getAllByRole('link')
          .map((link) => link.textContent),
      ).toEqual(['Old conversation']),
    );

    expect(await screen.findByText(REFUSAL)).toBeVisible();
    await waitFor(() => expect(composer()).toHaveValue(TEXT));
    expect(screen.getByText('How can I help?')).toBeVisible();
    expect(screen.queryByText('Chat deleted')).toBeNull();
    expect(router.push).not.toHaveBeenCalled();

    // Act + Assert: sending again creates a conversation again, and it is removed the same way
    await sendRefusedFirstMessage('t-2');
    expect(created).toBe(2);
    expect(deleteCalls).toEqual([]);
    await waitFor(() => expect(composer()).toHaveValue(TEXT));
    expect(screen.getByText(REFUSAL)).toBeVisible();
    expect(screen.queryByText('Chat deleted')).toBeNull();
  });

  // Fails when: the first message is lost with a conversation the server did not create — the field stays empty, or the
  //   text is not in the new chat's saved draft, where the next sign-in finds it.
  it('a first message whose conversation was not created stays in the new chat', async () => {
    server.use(
      threadListHandler(() => HttpResponse.json(threadList([]))),
      http.post(`${API}/api/threads`, () =>
        HttpResponse.json({}, { status: 500 }),
      ),
    );

    const user = userEvent.setup();
    renderWithRuntime({ pathname: '/', pointer: 'fine' });
    const composer = await screen.findByRole('textbox', { name: 'Message' });

    await user.type(composer, 'Make a plan{Enter}');

    await waitFor(() => expect(composer).toHaveValue('Make a plan'));

    expect(
      Object.entries(localStorage).filter(([key]) =>
        key.startsWith('aos_composer:'),
      ),
    ).toEqual([
      [
        expect.stringMatching(/:new$/),
        expect.stringContaining('"text":"Make a plan"'),
      ],
    ]);
  });

  // Catches: Enter in the open `@` list sending the message
  //   instead of choosing, a choice that leaves `@log` in the text, or a chip that does not reach the send.
  it('`@log` and Enter put the same chip as «+», remove `@log`, and the send carries the record id', async () => {
    // Arrange
    const RECORD = fixtureId(10);
    const thread = threadSummary({ id: 'a', title: 'Conversation A' });
    const sendBodies: unknown[] = [];

    server.use(
      threadListHandler(() => HttpResponse.json(threadList([thread]))),
      http.get(`${API}/api/threads/a`, () => HttpResponse.json(thread)),
      http.get(`${API}/api/threads/a/history`, () =>
        HttpResponse.json(conversationWithTurns(thread, ['Hello', 'Done.'])),
      ),
      http.get(`${API}/api/library`, () =>
        HttpResponse.json([
          recordSummary({ id: RECORD }),
          recordSummary({ id: fixtureId(11), name: 'Shift summary' }),
        ]),
      ),
      http.post(`${API}/api/threads/a/messages`, async ({ request }) => {
        sendBodies.push(await request.json());
        return HttpResponse.json(
          { messageId: null } satisfies SendMessageResponse,
          {
            status: 202,
          },
        );
      }),
    );

    const user = userEvent.setup();
    renderWithRuntime({ pathname: '/chat/a', pointer: 'fine' });
    await screen.findByText('Done.');
    const field = screen.getByRole('textbox', { name: 'Message' });

    // Act: `@log` narrows the list to «Log review»; Enter chooses it
    await user.type(field, 'Collect the status @log');
    const list = await screen.findByRole('listbox', { name: 'Agents' });

    expect(
      within(list)
        .getAllByRole('option')
        .map((option) => option.textContent),
    ).toEqual([expect.stringMatching(/^Log review/)]);

    expect(field).toHaveAttribute('role', 'combobox');
    await user.keyboard('{Enter}');

    // Assert: the chip of «+», `@log` removed, nothing sent yet
    expect(
      await screen.findByRole('group', { name: 'Log review' }),
    ).toBeVisible();

    expect(field).toHaveValue('Collect the status ');
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(sendBodies).toEqual([]);

    // Act + Assert: the send carries this record
    await user.type(field, 'from the logs{Enter}');

    await waitFor(() =>
      expect(sendBodies).toEqual([
        {
          text: 'Collect the status from the logs',
          tools: [{ kind: 'agent', id: RECORD }],
          sendKey: expect.any(String),
        },
      ]),
    );
  });
});
