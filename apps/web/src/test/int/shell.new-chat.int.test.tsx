// chat-shell / web-shell Integration Test — Design Doc: docs/features/chat-shell/design-web-shell.md (v1.9);
//   routes and stream: docs/features/agent-platform/design-web.md (v1.1, KD-1, KD-2)
// File: shell.new-chat.int.test.tsx — Test Strategy, "Integration Tests (I)"
// Generated: 2026-10-30 | Budget Used: 10 skeletons in 7 files (design-mandated: Test Strategy lists 7 integration files; over the 3/5 per-part limit, see generation report), 0/2 E2E (L1 checklist instead)
// Budget after the plan merges: 10 tests in 7 files, all implemented — no it.todo left (plan section on the integration test budget).
// ROI = (Business Value x Frequency + Legal x 10 + Defect Detection) / 11 (integration cost total, integration-e2e-testing skill)
// Test Type: Integration (Vitest + RTL + MSW 2, jsdom, real assistant-ui runtime over the feed store)
//
// Harness (src/test/): renderWithRuntime(options) from '@/test/render-with-runtime'
//   mounts ChatRuntimeProvider + ChatShell with mocked next/navigation (controlled pathname, router spy) and a test
//   event source for LiveStore (`live`: what the shell opened, frames pushed by the test).
//   MSW server from '@/test/msw-server' (onUnhandledRequest: 'error'); fixtures from '@/test/fixtures'
//   (built from @overture-os/contracts types, pass their schemas).
//   Page address in tests: jsdom url 'http://api.test' (vitest.config.ts); relative `/api/...` requests resolve against it. TZ = 'Europe/Berlin'.
// Mock boundary: network only (MSW) + the live event source + next/navigation (framework boundary). Runtime, stores,
//   adapters, ShellStatus, components — real. Do NOT mock features/shell/*, @overture-os/client, features/chat/feed/* or @assistant-ui/*.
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

import { conversationWithTurns } from '@/test/fixtures';
import { createTestLiveSource } from '@/test/live-source';
import { server, threadListHandler } from '@/test/msw-server';
import { renderWithRuntime } from '@/test/render-with-runtime';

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

describe('Shell: new chat lifecycle (FR-03, FR-04, AC-03.2 / AC-03.3 / AC-04.1)', () => {
  // AC-03.2: "If the user opened «New chat» and went to another conversation without sending anything, then the system
  //   shall not create a conversation nor show it in the list (no POST /api/threads requests)."
  // EARS: If-then (no-send branch; the send branch is the next test)
  // ROI: 7.2 | Business Value: 8 (no junk empty threads in history) | Frequency: 9 | Legal: false | Defect Detection: 7
  // Behavior: on /chat/a click «New chat» → / welcome → click link of thread b → zero POST /api/threads, list unchanged;
  //   the tab title follows the route (UX-04: «New chat — Overture OS», then «Conversation B — Overture OS»)
  // Fails when: «New chat» eagerly creates a server thread, or a local empty thread leaks into the list
  // @category: core-functionality
  // @dependency: ChatRuntimeProvider, ThreadListAdapter.initialize, AppSidebar, ThreadHistoryList, FeedStore, MSW
  // @complexity: medium
  it('AC-03.2: «New chat» then leaving without sending creates no thread and no list item', async () => {
    // Arrange
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-10-28T12:00:00+01:00'));
    const threadA = threadSummary({ id: 'a', title: 'Conversation A' });
    const threadB = threadSummary({ id: 'b', title: 'Conversation B' });
    let createCalls = 0;
    server.use(
      threadListHandler(() =>
        HttpResponse.json(threadList([threadA, threadB])),
      ),
      http.get(`${API}/api/threads/a`, () => HttpResponse.json(threadA)),
      http.get(`${API}/api/threads/b`, () => HttpResponse.json(threadB)),
      http.get(`${API}/api/threads/a/history`, () =>
        HttpResponse.json(
          conversationWithTurns(threadA, ['Message 1', 'Message 2']),
        ),
      ),
      http.get(`${API}/api/threads/b/history`, () =>
        HttpResponse.json(
          conversationWithTurns(threadB, ['Message 1', 'Message 2']),
        ),
      ),
      http.post(`${API}/api/threads`, () => {
        createCalls += 1;
        return HttpResponse.json(
          threadSummary({ id: 'unexpected', title: null }),
          { status: 201 },
        );
      }),
    );
    const user = userEvent.setup();
    const { router, setPathname } = renderWithRuntime({
      pathname: '/chat/a',
      pointer: 'fine',
    });
    const history = screen.getByRole('navigation', { name: 'Chat history' });
    const linkA = await within(history).findByRole('link', {
      name: 'Conversation A',
    });
    await waitFor(() => expect(linkA).toHaveAttribute('aria-current', 'page'));
    await screen.findByText('Message 2');

    // Act: «New chat» (SB-03) → the router goes to /
    const sidebarNewChat = screen
      .getAllByRole('button', { name: 'New chat' })
      .find((button) => button.closest('[data-slot="sidebar"]') !== null);
    if (sidebarNewChat === undefined)
      throw new Error('SB-03 «New chat» is not rendered');
    await user.click(sidebarNewChat);
    expect(router.push).toHaveBeenCalledWith('/');
    setPathname('/');
    await screen.findByText('How can I help?');
    await waitFor(() => expect(document.title).toBe('New chat — Overture OS'));

    // Act: leave for thread b without sending
    const leaveLink = within(history).getByRole('link', {
      name: 'Conversation B',
    });
    leaveLink.addEventListener('click', (event) => event.preventDefault());
    await user.click(leaveLink);
    setPathname('/chat/b');

    // Assert
    const linkB = within(history).getByRole('link', { name: 'Conversation B' });
    await waitFor(() => expect(linkB).toHaveAttribute('aria-current', 'page'));
    expect(createCalls).toBe(0);
    expect(
      within(history)
        .getAllByRole('link')
        .map((link) => link.textContent),
    ).toEqual(['Conversation A', 'Conversation B']);
    expect(within(history).queryByText('New chat')).toBeNull();
    await waitFor(() =>
      expect(document.title).toBe('Conversation B — Overture OS'),
    );
  });

  // AC-04.1: "When the first message is sent from /, the system shall replace the URL with /chat/<id> (id from POST /api/threads)
  //   without a reload and without a new page request."
  // AC-03.3 (merged into this test: the same first send): "When the first message of a new chat is sent, the system shall at once
  //   show the new conversation first under «Today», active, as «New chat»." The sorting rule itself is proven by the unit
  //   group-threads.test.ts; here only the wiring «accepted message → ShellStatus activity → grouping» is asserted.
  // KD-2 (design-web.md): "The first message of a new conversation waits for the stream's `ready` with the new `watch` for at most 1 s", so the first
  //   parts of the answer are not lost.
  // Design sequence: POST /api/threads → onThreadIdChange → history.replaceState → LiveStore.watch('thread:t-1') → `ready`
  //   → POST /api/threads/t-1/messages { text } (202) → GET /api/threads/t-1/history
  // ROI: 9.0 | Business Value: 10 (thread persistence + addressable URL) | Frequency: 9 | Legal: false | Defect Detection: 9
  // ROI (AC-03.3): 7.2 | Business Value: 8 | Frequency: 9 | Legal: false | Defect Detection: 7 (local activity + grouping)
  // Behavior: on / type + Enter → POST /api/threads (201 {id:'t-1'}) while no source watches t-1 → the store opens the source
  //   `/api/events?watch=thread%3At-1` → the test sends `ready` → POST /api/threads/t-1/messages with { text: 'Make a plan' };
  //   the re-read shows the answer «Done.»; window.history.replaceState called with '/chat/t-1'; router.push / router.replace
  //   not called; existing thread updated today 09:00 → after the send at 12:00 «Today» first link = «New chat»,
  //   aria-current="page"; tab title «New chat — Overture OS» (UX-04)
  // Fails when: the message is sent before the thread is created or before the stream watches it, carries another id,
  //   the URL changes via push/navigation or is not updated; the new item lands below older ones (grouping by stale server
  //   time only), is not active, or shows an empty title
  // @category: integration
  // @dependency: ChatRuntimeProvider, useThreadFeedRuntime, ThreadListAdapter.initialize, LiveStore (test source), FeedStore,
  //   url-sync, ShellStatus.activityAt, groupThreads, ThreadHistoryItem, MSW
  // @complexity: high
  it('AC-04.1 + AC-03.3: first send creates the thread, waits for the stream watching it, sends, replaces URL with /chat/t-1 and shows it first in «Today», active, as «New chat»', async () => {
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

    // Assert (AC-04.1, KD-2): create → the stream watches the new thread and is ready → send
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

    // Assert (AC-03.3)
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

  // plugins CM-01, CM-02 (AC-06.1, AC-06.2 web half; UXRD MC-14): «+» lists every skill the user sees under «Skills» —
  //   «by hand» at one agents do not take by themselves — and a plugin's namesake of one's own skill says «· plugin …».
  // Fails when: a skill not offered to agents is left out of «Skills», a skill shows among «Agents», the two namesakes
  //   read the same, or the chosen plugin's skill does not become the chip with its plugin.
  it('«Skills» in «+» offers own and plugin skills told apart, and the chosen one becomes the skill chip', async () => {
    // Arrange: Anna's agent, her skill «Code review» agents do not take themselves, the namesake of the plugin «db-tools»
    const pluginSkill = fixtureId(12);
    server.use(
      threadListHandler(() => HttpResponse.json(threadList([]))),
      http.get(`${API}/api/library`, () =>
        HttpResponse.json([
          recordSummary({ id: fixtureId(10) }),
          recordSummary({
            id: fixtureId(11),
            kind: 'skill',
            name: 'Code review',
            description: 'How to review code',
            offerInChat: false,
          }),
          recordSummary({
            id: pluginSkill,
            kind: 'skill',
            name: 'db-tools:Code review',
            description: 'How to review migrations',
            offerInChat: true,
            mine: false,
            plugin: { id: fixtureId(20), name: 'db-tools', key: null },
          }),
        ]),
      ),
    );
    const user = userEvent.setup();
    renderWithRuntime({ pathname: '/', pointer: 'fine' });

    // Act
    await user.click(await screen.findByRole('button', { name: 'Add' }));

    // Assert: the agent under «Agents», both skills under «Skills», told apart by the source and the mark
    const itemsOf = (group: string): (string | null)[] =>
      within(screen.getByRole('group', { name: group }))
        .getAllByRole('menuitem')
        .map((item) => item.textContent);
    expect(
      await screen.findByRole('group', { name: 'Skills' }),
    ).toBeInTheDocument();
    expect(itemsOf('Agents')).toEqual([
      'Log reviewLooks for the causes of errors in the logs',
    ]);
    expect(itemsOf('Skills')).toEqual([
      'Code reviewHow to review codeby hand',
      'Code review· plugin db-toolsHow to review migrations',
    ]);

    // Act: the plugin's skill
    await user.click(screen.getByRole('menuitem', { name: /plugin db-tools/ }));

    // Assert: its chip names the plugin after the name (record-label.md, the chip: «· {plugin}»)
    const chip = await screen.findByRole('group', { name: 'Code review' });
    expect(chip).toHaveTextContent('Code review· db-tools');
  });

  // improvements UC-9: AC-13.1 (design-web.md KD-7; UXRD IM-12). Catches: Enter in the open `@` list sending the message
  //   instead of choosing, a choice that leaves `@log` in the text, or a chip that does not reach the send.
  it('UC-9: `@log` and Enter put the same chip as «+», remove `@log`, and the send carries the record id', async () => {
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
