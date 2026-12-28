// chat-shell / web-shell Integration Test — Design Doc: docs/features/chat-shell/design-web-shell.md (v1.9);
//   routes and stream: docs/features/agent-platform/design-web.md (v1.1, KD-1, KD-2)
// File: shell.list.int.test.tsx — Test Strategy, "Integration Tests (I)"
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
//   Page address in tests: jsdom url 'http://api.test' (vitest.config.ts); relative `/api/...` requests resolve against it.
// Mock boundary: network only (MSW) + the live event source + next/navigation (framework boundary). Runtime, stores,
//   adapters, ShellStatus, components — real. Do NOT mock features/shell/*, features/chat/threads-api-client.ts, features/chat/feed/*, lib/live/* or @assistant-ui/*.
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type {
  SendMessageResponse,
  ThreadForksResponse,
} from '@overture-os/contracts';
import { http, HttpResponse } from 'msw';
import { toast } from 'sonner';
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { historyEntry } from '@overture-os/contracts/testing';
import {
  agentNode,
  conversationView,
  conversationWithTurns,
  fixtureId,
  threadList,
  threadSummary,
} from '@/test/fixtures';
import { server, threadListHandler } from '@/test/msw-server';
import { renderWithRuntime } from '@/test/render-with-runtime';

const API = 'http://api.test';

type User = ReturnType<typeof userEvent.setup>;

afterEach(() => {
  vi.useRealTimers();
});

describe('Shell: thread list errors (FR-01, AC-01.5 / AC-01.7)', () => {
  // AC-01.7: "If the GET /api/threads answer fails ThreadListResponseSchema, then the system shall
  //   put the list into the AC-01.5 state, while the composer and «New chat» keep working."
  // AC-01.5: "If the first page request fails, then the system shall show
  //   «Couldn't load chats» and «Retry», which re-requests the first page."
  //   The «Retry» branch is merged into this test: the same list-error scenario continues after the composer check.
  //   The button's look and its onRetry call are covered by the component test thread-history-list.test.tsx.
  // EARS: If-then (branch: invalid payload path; valid path covered by shell.new-chat / C tests), then the retry branch of AC-01.5
  // ROI: 2.3 | Business Value: 8 (shell must stay usable when list fails) | Frequency: 2 (rare) | Legal: false | Defect Detection: 9 (library swallows errors; adapter must map to loadError)
  // ROI (AC-01.5 retry): 2.0 | Business Value: 7 | Frequency: 2 | Legal: false | Defect Detection: 8 (retry must call threads.reload, not no-op)
  // Behavior: GET /api/threads → 200 with body failing schema → sidebar SB-09 Error in role="alert";
  //   composer still accepts input and first send creates a new thread (POST /api/threads, then, once the stream watches it,
  //   POST /api/threads/t-new/messages);
  //   click «Retry» → second GET /api/threads (no cursor) → 200 → list rendered
  // Fails when: the adapter passes the invalid payload through / throws into the React tree / blocks the composer;
  //   «Retry» does not re-request page 1, requests with a cursor, or the error state persists after success
  // @category: core-functionality
  // @dependency: ThreadListAdapter, threads-api-client, ShellStatus, AppSidebar, ThreadHistoryList, Thread (composer), FeedStore,
  //   LiveStore (test source), MSW
  // @complexity: high
  it('AC-01.7 + AC-01.5: invalid list payload shows the sidebar error while the composer still sends a new chat; «Retry» re-requests page 1 and renders the list', async () => {
    // Arrange
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-10-28T12:00:00+01:00'));
    const listUrls: URL[] = [];
    const threadNew = threadSummary({ id: 't-new', title: null });
    let accepted = false;
    server.use(
      threadListHandler(({ request }) => {
        listUrls.push(new URL(request.url));
        if (listUrls.length === 1)
          return HttpResponse.json({ threads: [{ id: 42 }], nextCursor: 'x' });
        return HttpResponse.json(
          threadList([
            threadSummary({
              id: 't-new',
              title: null,
              updatedAt: '2026-10-28T11:00:00.000Z',
            }),
            threadSummary({
              id: 'a',
              title: 'Release plan',
              updatedAt: '2026-10-28T10:00:00.000Z',
            }),
          ]),
        );
      }),
      http.post(`${API}/api/threads`, () =>
        HttpResponse.json(threadNew, { status: 201 }),
      ),
      http.post(`${API}/api/threads/t-new/messages`, () => {
        accepted = true;
        const body: SendMessageResponse = { messageId: null };
        return HttpResponse.json(body, { status: 202 });
      }),
      http.get(`${API}/api/threads/t-new/history`, () =>
        // Before its first message the conversation does not exist: a read is 404, as on the server.
        accepted
          ? HttpResponse.json(
              conversationWithTurns(threadNew, ['Hello', 'Hello!']),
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
      http.get(`${API}/api/threads/t-new`, () => HttpResponse.json(threadNew)),
    );
    const posts: { path: string; body: unknown }[] = [];
    const recordPost = async ({ request }: { request: Request }) => {
      if (request.method !== 'POST') return;
      const text = await request.clone().text();
      posts.push({
        path: new URL(request.url).pathname,
        body: text === '' ? undefined : JSON.parse(text),
      });
    };
    server.events.on('request:start', recordPost);
    onTestFinished(() => {
      server.events.removeListener('request:start', recordPost);
    });
    const user = userEvent.setup();
    const { live } = renderWithRuntime({ pathname: '/', pointer: 'fine' });
    expect(
      screen.getByRole('status', { name: 'Loading chats…' }),
    ).toBeInTheDocument();

    // Act 1: the list fails, the composer sends a new chat
    await screen.findByRole('alert');
    await user.type(screen.getByRole('textbox', { name: 'Message' }), 'Hello');
    await user.keyboard('{Enter}');
    await waitFor(() =>
      expect(live.current()?.url).toBe(
        `${API}/api/events?watch=thread%3At-new`,
      ),
    );
    live.emit('ready', {});
    await screen.findByText('Hello!');

    // Assert 1 (AC-01.7)
    const history = screen.getByRole('navigation', { name: 'Chat history' });
    const alert = within(history).getByRole('alert');
    expect(alert).toHaveTextContent("Couldn't load chats");
    const retry = within(history).getByRole('button', { name: 'Retry' });
    expect(alert).not.toContainElement(retry);
    expect(screen.queryByRole('status', { name: 'Loading chats…' })).toBeNull();
    for (const button of screen.getAllByRole('button', { name: 'New chat' }))
      expect(button).toBeEnabled();
    await waitFor(() =>
      expect(posts.map((post) => post.path)).toEqual([
        '/api/threads',
        '/api/threads/t-new/messages',
      ]),
    );
    expect(posts[1].body).toEqual({
      text: 'Hello',
      sendKey: expect.any(String),
    });
    expect(screen.getByText('Hello')).toBeInTheDocument();
    expect(screen.getByText('Hello!')).toBeInTheDocument();

    // Act 2 (AC-01.5 retry)
    await user.click(retry);
    const link = await within(history).findByRole('link', {
      name: 'Release plan',
    });

    // Assert 2
    expect(listUrls).toHaveLength(2);
    expect(listUrls[1].searchParams.has('cursor')).toBe(false);
    expect(
      within(history).getByRole('heading', { level: 2, name: 'Today' }),
    ).toBeInTheDocument();
    expect(link).toHaveAttribute('href', '/chat/a');
    expect(screen.queryByText("Couldn't load chats")).toBeNull();
  });
});

// create-and-test / chat-web — Design Doc: docs/features/create-and-test/design-chat-web.md, Test Strategy UC-6, UC-8 (KD-8 – KD-10,
//   Flow 3); UXRD FK-01 – FK-04, MC-18 – MC-20. Server-side proofs (who may fork, what the fork copies) are apps/api create-and-test-fork.
describe('create-and-test / chat-web — branches from the list', () => {
  const SOURCE = fixtureId(91);
  const FORK = fixtureId(92);

  afterEach(() => {
    toast.dismiss();
  });

  const feedDivider = (): HTMLElement => {
    const divider = document.querySelector<HTMLElement>(
      '[data-slot="feed-divider"]',
    );
    if (divider === null) throw new Error('no feed divider');
    return divider;
  };

  const rowMenu = async (user: User, title: string) => {
    const history = screen.getByRole('navigation', { name: 'Chat history' });
    await user.click(
      await within(history).findByRole('button', {
        name: `Actions for chat “${title}”`,
      }),
    );
    return (await screen.findAllByRole('menuitem')).map(
      (item) => item.textContent,
    );
  };

  // UC-6: AC-09.3, AC-11.3, AC-11.5, AC-11.8. Catches: a fork row without its icon, a fork without its divider, a link to a deleted
  //   source, «Forks · N» with no fork, an address change on a refusal.
  it('UC-6: «Fork chat» opens the fork with its icon and divider; the source counts its forks; a refusal keeps the address', async () => {
    const source = (forkCount: number) =>
      threadSummary({ id: SOURCE, title: 'Jira review', forkCount });
    const forkedFrom = (title: string | null) => ({
      threadId: SOURCE,
      title,
      throughSeq: 2,
    });
    const fork = (title: string | null) =>
      threadSummary({
        id: FORK,
        title: 'Jira review',
        createdAt: '2026-10-28T10:05:00.000Z',
        forkedFrom: forkedFrom(title),
      });
    let forkAnswer: 'refused' | 'created' = 'refused';
    let sourceTitle: string | null = 'Jira review';
    let forkCount = 0;
    server.use(
      threadListHandler(() =>
        HttpResponse.json(threadList([source(forkCount)])),
      ),
      http.get(`${API}/api/threads/${SOURCE}`, () =>
        HttpResponse.json(source(forkCount)),
      ),
      http.get(`${API}/api/threads/${SOURCE}/history`, () =>
        HttpResponse.json(
          conversationWithTurns(source(forkCount), ['Review Jira', 'Done']),
        ),
      ),
      http.post(`${API}/api/threads/${SOURCE}/fork`, () =>
        forkAnswer === 'refused'
          ? HttpResponse.json(
              {
                statusCode: 409,
                message: 'The conversation cannot be forked now',
                errorCode: 'FORK_REFUSED',
                reason: 'answering',
              },
              { status: 409 },
            )
          : HttpResponse.json(fork(sourceTitle), { status: 201 }),
      ),
      http.get(`${API}/api/threads/${FORK}`, () =>
        HttpResponse.json(fork(sourceTitle)),
      ),
      http.get(`${API}/api/threads/${FORK}/history`, () =>
        HttpResponse.json(
          conversationView({
            thread: fork(sourceTitle),
            entries: [
              historyEntry({
                kind: 'task',
                seq: 1,
                content: { text: 'Review Jira' },
              }),
              historyEntry({
                kind: 'model_answer',
                seq: 2,
                content: { text: 'Done' },
              }),
              historyEntry({
                kind: 'event',
                seq: 3,
                content: { event: 'forked', reason: null, model: null },
              }),
            ],
          }),
        ),
      ),
      http.get(`${API}/api/threads/${SOURCE}/forks`, () =>
        HttpResponse.json({
          threads: [fork(sourceTitle)],
        } satisfies ThreadForksResponse),
      ),
    );
    const user = userEvent.setup();
    const view = renderWithRuntime({ pathname: `/chat/${SOURCE}` });
    await screen.findByText('Done');
    expect(
      screen.queryByRole('button', { name: /Forks of this chat/ }),
    ).toBeNull();

    // Refused: the notice names the reason, the address stays
    expect(await rowMenu(user, 'Jira review')).toContain('Fork chat');
    await user.click(screen.getByRole('menuitem', { name: 'Fork chat' }));
    expect(
      await screen.findByText(
        "Can't branch the chat right now: the agent is still answering.",
      ),
    ).toBeInTheDocument();
    expect(view.router.push).not.toHaveBeenCalled();

    // Created: the fork opens with its icon in the list and the divider linking the source
    forkAnswer = 'created';
    await rowMenu(user, 'Jira review');
    await user.click(screen.getByRole('menuitem', { name: 'Fork chat' }));
    await waitFor(() =>
      expect(view.router.push).toHaveBeenCalledWith(`/chat/${FORK}`),
    );
    view.setPathname(`/chat/${FORK}`);
    const history = screen.getByRole('navigation', { name: 'Chat history' });
    expect(
      await within(history).findByRole('link', {
        name: 'Jira review, fork',
      }),
    ).toHaveAttribute('href', `/chat/${FORK}`);
    expect(
      within(history).getByRole('link', { name: 'Jira review' }),
    ).toBeInTheDocument();
    const divider = await waitFor(feedDivider);
    expect(divider).toHaveTextContent('Forked from “Jira review”');
    expect(
      within(divider).getByRole('link', { name: 'Jira review' }),
    ).toHaveAttribute('href', `/chat/${SOURCE}`);

    // The source deleted: the divider says so, without a link
    sourceTitle = null;
    await waitFor(() =>
      expect(view.live.current()?.url).toBe(
        `${API}/api/events?watch=thread%3A${FORK}`,
      ),
    );
    view.live.emit('ready', {});
    await waitFor(() =>
      expect(feedDivider()).toHaveTextContent(
        'Forked from a deleted conversation',
      ),
    );
    expect(within(feedDivider()).queryByRole('link')).toBeNull();

    // The source: «Forks · 1», its menu lists the fork with its time
    forkCount = 1;
    view.setPathname(`/chat/${SOURCE}`);
    await waitFor(() =>
      expect(view.live.current()?.url).toBe(
        `${API}/api/events?watch=thread%3A${SOURCE}`,
      ),
    );
    view.live.emit('ready', {});
    await user.click(
      await screen.findByRole('button', { name: 'Forks of this chat: 1' }),
    );
    const item = await screen.findByRole('menuitem', {
      name: /Jira review/,
    });
    expect(item).toHaveTextContent('Oct 28, 11:05');
    expect(item).toHaveAttribute('href', `/chat/${FORK}`);
  });

  // UC-8: AC-11.3. Catches: «Fork chat» on a conversation that is not a chat (a test run's or a training's).
  it('UC-8: a row with forkable false has no «Fork chat»', async () => {
    server.use(
      threadListHandler(() =>
        HttpResponse.json(
          threadList([
            threadSummary({
              id: SOURCE,
              title: 'Testing "Order review"',
              forkable: false,
            }),
          ]),
        ),
      ),
    );
    const user = userEvent.setup();
    renderWithRuntime({ pathname: '/' });

    const items = await rowMenu(user, 'Testing "Order review"');
    expect(items).toContain('Rename');
    expect(items).not.toContain('Fork chat');
  });

  // improvements UC-10: AC-14.1, AC-14.2, FR-14 (design-web.md KD-2, KD-3, Flow 2; UXRD IM-13). Catches: an edit sent without
  //   its chip or number, a refusal that loses the text, «Edit» on a busy conversation or on a schedule's message.
  it('UC-10: «Edit» forks with the edited text and the chip and enters the branch; a refusal keeps the text', async () => {
    const RECORD = fixtureId(93);
    const thread = threadSummary({ id: SOURCE, title: 'Payments' });
    const entries = [
      historyEntry({
        kind: 'task',
        seq: 1,
        content: {
          text: 'Why have payments failed since 14:00?',
          tools: [{ id: RECORD, kind: 'agent', name: 'Log review' }],
        },
      }),
      historyEntry({
        kind: 'model_answer',
        seq: 2,
        content: { text: 'Looking' },
      }),
      historyEntry({
        kind: 'user_message',
        seq: 3,
        content: {
          text: 'Payments summary',
          schedule: { scheduleId: 's1', name: 'Morning', manual: false },
        },
      }),
      historyEntry({
        kind: 'model_answer',
        seq: 4,
        content: { text: 'Summary' },
      }),
    ];
    let busy = true;
    let forkAnswer: 'refused' | 'created' = 'refused';
    const forkBodies: unknown[] = [];
    server.use(
      threadListHandler(() => HttpResponse.json(threadList([thread]))),
      http.get(`${API}/api/threads/${SOURCE}`, () => HttpResponse.json(thread)),
      http.get(`${API}/api/threads/${SOURCE}/history`, () =>
        HttpResponse.json(
          conversationView({
            thread,
            entries,
            // A subagent still works: the server would refuse the fork (KD-3).
            agents: busy
              ? [agentNode({ agentId: 'a1', status: 'working' })]
              : [],
          }),
        ),
      ),
      http.post(`${API}/api/threads/${SOURCE}/fork`, async ({ request }) => {
        forkBodies.push(await request.json());
        return forkAnswer === 'refused'
          ? HttpResponse.json(
              {
                statusCode: 409,
                message: 'The conversation cannot be forked now',
                errorCode: 'FORK_REFUSED',
                reason: 'answering',
              },
              { status: 409 },
            )
          : HttpResponse.json(threadSummary({ id: FORK, title: 'Payments' }), {
              status: 201,
            });
      }),
    );
    const user = userEvent.setup();
    const view = renderWithRuntime({ pathname: `/chat/${SOURCE}` });
    await screen.findByText('Why have payments failed since 14:00?');
    expect(screen.queryByRole('button', { name: 'Edit' })).toBeNull();

    // The subagent finished: the re-read shows «Edit» on the user's own message only
    busy = false;
    await waitFor(() =>
      expect(view.live.current()?.url).toBe(
        `${API}/api/events?watch=thread%3A${SOURCE}`,
      ),
    );
    view.live.emit('ready', {});
    await waitFor(() =>
      expect(screen.getAllByRole('button', { name: 'Edit' })).toHaveLength(1),
    );
    const scheduled = screen
      .getByText('Payments summary')
      .closest<HTMLElement>('[data-role="user"]');
    if (scheduled === null) throw new Error('no schedule message');
    expect(
      within(scheduled).queryByRole('button', { name: 'Edit' }),
    ).toBeNull();

    // Refused: the notice, the field keeps the corrected text, the address stays
    await user.click(screen.getByRole('button', { name: 'Edit' }));
    const field = screen.getByRole('textbox', { name: 'Edit' });
    expect(field).toHaveValue('Why have payments failed since 14:00?');
    expect(field).toHaveFocus();
    await user.type(field, ' On staging{Enter}');
    expect(
      await screen.findByText(
        "Can't branch the chat right now: the agent is still answering.",
      ),
    ).toBeInTheDocument();
    await waitFor(() => expect(field).toBeEnabled());
    expect(field).toHaveValue(
      'Why have payments failed since 14:00? On staging',
    );
    expect(view.router.push).not.toHaveBeenCalled();

    // Created: the body carries the number, the text and the chip; the branch opens by its address
    forkAnswer = 'created';
    const editor = field.closest<HTMLElement>(
      '[data-slot="aui_user-message-edit"]',
    );
    if (editor === null) throw new Error('no edit field');
    await user.click(within(editor).getByRole('button', { name: 'Send' }));
    await waitFor(() =>
      expect(view.router.push).toHaveBeenCalledWith(`/chat/${FORK}`),
    );
    expect(forkBodies).toEqual([
      {
        edit: {
          seq: 1,
          text: 'Why have payments failed since 14:00? On staging',
          tools: [{ kind: 'agent', id: RECORD }],
        },
      },
      {
        edit: {
          seq: 1,
          text: 'Why have payments failed since 14:00? On staging',
          tools: [{ kind: 'agent', id: RECORD }],
        },
      },
    ]);
    // The source conversation is unchanged: its message is back in place of the field
    expect(
      screen.getByText('Why have payments failed since 14:00?'),
    ).toBeInTheDocument();
  });
});

// improvements UC-6: AC-11.1 (design-web.md KD-5; UXRD IM-09, MC-10). Catches: a state that never reaches its row, a list
//   that does not re-read on a `tree` note for a listed conversation, «new answer» lit on the open conversation, a
//   branch from «Ask aside» missing from the list, its stream left open once its tab is off screen (feed-widgets
//   design-beside.md, Invariant 5).
describe('improvements / web — conversation states in the list', () => {
  const SOURCE = fixtureId(94);
  const BRANCH = fixtureId(95);
  const WORKING = fixtureId(96);
  const DESKTOP = { '(min-width: 1024px)': true, '(min-width: 768px)': true };

  it('UC-6: rows say their state in hidden text; a `tree` note re-reads page 1; the open conversation shows no «new answer»; a hidden beside conversation does', async () => {
    const thread = threadSummary({ id: SOURCE, title: 'Incident analysis' });
    const branch = threadSummary({ id: BRANCH, title: 'Analysis' });
    const entries = [
      historyEntry({
        kind: 'task',
        seq: 1,
        content: { text: 'What failed overnight?' },
      }),
      historyEntry({
        kind: 'model_answer',
        seq: 2,
        content: { text: 'Log collector' },
      }),
    ];
    let listReads = 0;
    let workingDone = false;
    let branchCreated = false;
    server.use(
      threadListHandler(() => {
        listReads += 1;
        return HttpResponse.json(
          threadList([
            ...(branchCreated
              ? [{ ...branch, state: 'new_answer' as const }]
              : []),
            { ...thread, state: 'new_answer' },
            {
              ...threadSummary({ id: WORKING, title: 'Build' }),
              state: workingDone ? null : 'working',
            },
            {
              ...threadSummary({ id: fixtureId(97), title: 'Access requests' }),
              state: 'waiting_for_you',
            },
            {
              ...threadSummary({ id: fixtureId(98), title: 'Report' }),
              state: 'new_answer',
            },
            {
              ...threadSummary({ id: fixtureId(99), title: 'Import' }),
              state: 'failed',
            },
            threadSummary({ id: fixtureId(100), title: 'Notes' }),
          ]),
        );
      }),
      http.get(`${API}/api/threads/${SOURCE}`, () => HttpResponse.json(thread)),
      http.get(`${API}/api/threads/${SOURCE}/history`, () =>
        HttpResponse.json(conversationView({ thread, entries })),
      ),
      http.get(`${API}/api/threads/${BRANCH}/history`, () =>
        HttpResponse.json(conversationView({ thread: branch, entries })),
      ),
      http.post(`${API}/api/threads/${SOURCE}/fork`, () => {
        branchCreated = true;
        return HttpResponse.json(branch, { status: 201 });
      }),
    );
    const user = userEvent.setup();
    const view = renderWithRuntime({
      pathname: `/chat/${SOURCE}`,
      media: DESKTOP,
    });
    const history = screen.getByRole('navigation', { name: 'Chat history' });
    const link = (name: string) => within(history).findByRole('link', { name });

    // Each state by its hidden text; the read one and the open one carry none
    expect(await link('Build, working')).toBeInTheDocument();
    expect(await link('Access requests, waiting for you')).toBeInTheDocument();
    expect(await link('Report, new answer')).toBeInTheDocument();
    expect(await link('Import, failed')).toBeInTheDocument();
    expect(await link('Notes')).toBeInTheDocument();
    expect(await link('Incident analysis')).toHaveAttribute(
      'aria-current',
      'page',
    );

    // A `tree` note for a listed conversation re-reads page 1
    await screen.findByText('Log collector');
    await waitFor(() =>
      expect(view.live.current()?.url).toBe(
        `${API}/api/events?watch=thread%3A${SOURCE}`,
      ),
    );
    const readsBefore = listReads;
    workingDone = true;
    view.live.emit('change', { threadId: WORKING, kind: 'state' });
    expect(await link('Build')).toBeInTheDocument();
    expect(listReads).toBeGreaterThan(readsBefore);

    // The branch from «Ask aside» opens beside with its own stream, and joins the list
    await user.click(await screen.findByRole('button', { name: 'Ask aside' }));
    // The open panel folds the sidebar (jsdom has no width); closing it brings the list back.
    const panel = await screen.findByRole('complementary', {
      name: 'Panel',
    });
    expect(
      await within(panel).findByRole('tab', { name: 'Analysis' }),
    ).toHaveAttribute('aria-selected', 'true');
    const besideStream = `${API}/api/events?watch=thread%3A${BRANCH}`;
    await waitFor(() =>
      expect(view.live.current({ url: besideStream })).toBeDefined(),
    );
    await user.click(within(panel).getByRole('button', { name: 'Hide panel' }));
    // Hidden, the beside conversation is off screen: its stream closes and its row shows its «new answer»
    // (feed-widgets design-beside.md, Invariant 5, C3 «живой ответ»).
    expect(view.live.current({ url: besideStream })).toBeUndefined();
    const listAgain = await screen.findByRole('navigation', {
      name: 'Chat history',
    });
    // Page 1 was read for the note less than a second ago: this read waits out the interval.
    expect(
      await within(listAgain).findByRole(
        'link',
        { name: 'Analysis, new answer' },
        { timeout: 3000 },
      ),
    ).toHaveAttribute('href', `/chat/${BRANCH}`);
  });
});
