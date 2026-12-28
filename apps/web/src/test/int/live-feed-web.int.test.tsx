// live-feed / web Integration Test - Design Doc: docs/features/live-feed/design-web.md (KD-1, KD-2, KD-7); UXRD LF-01, LF-05, LF-06.
// File: live-feed-web.int.test.tsx
// Generated: 2026-11-28 | Budget Used: 3/3 integration, 0/2 E2E (the journeys need a real browser: scroll anchoring and
//   notification replacement across tabs are checked by the browser-check skill and spikes S-1 / S-2, not by a test)
// Test Type: Integration (Vitest + RTL + MSW, jsdom, real assistant-ui runtime over the feed store)
//
// Harness: as shell.open-thread.int.test.tsx - renderWithRuntime from '@/test/render-with-runtime' (ChatRuntimeProvider + ChatShell,
//   next/navigation mocked, test event source for LiveStore: `source.emit('change', {...})`), MSW server from '@/test/msw-server',
//   fixtures from '@/test/fixtures', deferred() to hold a response.
// Mock boundary: network (MSW) + the live event source + next/navigation. Real: LiveStore, FeedStore, runtime, adapters, components.
// Do NOT mock features/shell/*, features/chat/threads-api-client.ts, features/chat/feed/*, lib/live/* or @assistant-ui/*.
// Requests are recorded with `server.events.on('request:start')`; a request without a handler fails the test (onUnhandledRequest: 'error').

import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ConversationView } from '@overture-os/contracts';
import { http, HttpResponse } from 'msw';
import { describe, expect, it, onTestFinished } from 'vitest';
import { historyEntry } from '@overture-os/contracts/testing';
import {
  conversationView,
  deferred,
  threadList,
  threadSummary,
} from '@/test/fixtures';
import { server, threadListHandler } from '@/test/msw-server';
import { renderWithRuntime } from '@/test/render-with-runtime';

const API = 'http://api.test';

/** Every GET from now on, as `path?query`. */
function recordReads(): string[] {
  const reads: string[] = [];
  const record = ({ request }: { request: Request }): void => {
    if (request.method !== 'GET') return;
    const url = new URL(request.url);
    reads.push(url.pathname + url.search);
  };
  server.events.on('request:start', record);
  onTestFinished(() => {
    server.events.removeListener('request:start', record);
  });
  return reads;
}

const answer = (seq: number, text: string) =>
  historyEntry({ kind: 'model_answer', seq, content: { text } });

describe('live-feed web (FR-06, FR-07, FR-10)', () => {
  // AC: AC-06.1 "…the agent finishes an entry, then the feed shows it after one read of the feed, while the conversation list, the waiting counter and the agent tree are not re-read."
  // AC: AC-06.2 "Given the state of another conversation changed, when the signal arrives, then the mark of that conversation in the list is updated, while the feed of the open conversation is not re-read."
  // Catches: any of the listeners still subscribed to every `change` (a re-read per entry); a feed that re-reads on another
  //   thread's `state`; a listener subscribed with the wrong kinds so its part of the screen goes stale (the count or list does
  //   not update on `state`).
  it("AC-06.1 AC-06.2: an entry of the open thread re-reads only its feed; another thread's state re-reads only the list", async () => {
    const x = threadSummary({ id: 'x', title: 'Open one' });
    const y = threadSummary({ id: 'y', title: 'Other one' });
    const entries = [
      historyEntry({ kind: 'task', seq: 1, content: { text: 'Question' } }),
      answer(2, 'First answer'),
    ];
    let yWorks = false;
    server.use(
      threadListHandler(() =>
        HttpResponse.json(
          threadList([x, { ...y, state: yWorks ? 'working' : null }]),
        ),
      ),
      http.get(`${API}/api/threads/x`, () => HttpResponse.json(x)),
      http.get(`${API}/api/threads/x/history`, ({ request }) => {
        const afterSeq = Number(
          new URL(request.url).searchParams.get('afterSeq') ?? 0,
        );
        return HttpResponse.json(
          conversationView({
            thread: x,
            chat: {
              status: 'idle',
              failureReason: null,
              rootAgentId: 'x',
              model: 'claude-haiku-4-5',
              reasoning: 'off',
              retryable: false,
              compactable: false,
              waitReason: null,
              contextTokens: null,
              compactionThreshold: 180_000,
              costUsd: 0,
            },
            entries: entries.filter((entry) => entry.seq > afterSeq),
            seenThroughSeq: 2,
          }),
        );
      }),
    );
    const reads = recordReads();
    const view = renderWithRuntime({ pathname: '/chat/x' });
    const history = screen.getByRole('navigation', { name: 'Chat history' });
    await screen.findByText('First answer');
    await within(history).findByRole('link', { name: 'Other one' });
    await waitFor(() =>
      expect(view.live.current()?.url).toBe(
        `${API}/api/events?watch=thread%3Ax`,
      ),
    );
    // The mount's reads are over before the first signal is counted: the waiting counter and the notification centre.
    await waitFor(() => expect(reads).toContain('/api/agents/awaiting'));
    await waitFor(() =>
      expect(reads).toContain('/api/threads?filter=attention'),
    );

    // An entry of the open thread's own agent
    reads.length = 0;
    entries.push(answer(3, 'Second answer'));
    view.live.emit('change', { threadId: 'x', kind: 'entries', agentId: 'x' });
    await screen.findByText('Second answer');
    // The tasks and documents of the thread follow its entries by design; nothing else is read.
    expect(
      reads.filter(
        (read) => !/^\/api\/(agents|threads)\/x\/(tasks|documents)$/.test(read),
      ),
    ).toEqual(['/api/threads/x/history?afterSeq=2']);

    // The state of another thread
    reads.length = 0;
    yWorks = true;
    view.live.emit('change', { threadId: 'y', kind: 'state' });
    expect(
      await within(history).findByRole('link', { name: 'Other one, working' }),
    ).toBeInTheDocument();
    await waitFor(() => expect(reads).toContain('/api/agents/awaiting'));
    expect(reads.filter((read) => read.includes('/history'))).toEqual([]);
  });

  // AC: AC-07.1 "…a conversation of several thousand entries with nothing unread, when the user opens it, then the last entries are visible."
  // AC: AC-07.3 "…presses «Show earlier messages» and the earlier window loads…" (the entries go above; the scroll position is a browser check)
  // AC: design-web FR-07 "A load that failed shows MC-1 and «Retry» in place of the button, and the entries already read stay in place."
  // Catches: a button that stays silent because the runtime gets no `hasOlder` or no load handler (the state before this feature);
  //   an error that only goes to the log and leaves the button looking idle; a failed load that clears the feed.
  it('AC-07.1 AC-07.3: the last window opens with the load-earlier button; a failure shows MC-1 with retry, and the retry puts the earlier window above', async () => {
    const thread = threadSummary({ id: 't-long', title: 'Long one' });
    const older = [
      historyEntry({ kind: 'task', seq: 1, content: { text: 'Beginning' } }),
      answer(2, 'Early answer'),
    ];
    const last = [
      historyEntry({
        kind: 'user_message',
        seq: 3,
        content: { text: 'Recent question' },
      }),
      answer(4, 'Recent answer'),
    ];
    const earlierReads: string[] = [];
    let fail = true;
    const held = deferred();
    server.use(
      threadListHandler(() => HttpResponse.json(threadList([thread]))),
      http.get(`${API}/api/threads/t-long`, () => HttpResponse.json(thread)),
      http.get(`${API}/api/threads/t-long/history`, async ({ request }) => {
        const params = new URL(request.url).searchParams;
        const page = (
          entries: ConversationView['entries'],
          hasOlder: boolean,
        ) =>
          HttpResponse.json(
            conversationView({ thread, entries, hasOlder, seenThroughSeq: 4 }),
          );
        if (params.has('afterSeq')) return page([], false);
        if (!params.has('beforeSeq')) return page(last, true);
        earlierReads.push(params.toString());
        if (fail) return new HttpResponse(null, { status: 500 });
        await held.promise;
        return page(older, false);
      }),
    );
    const user = userEvent.setup();
    renderWithRuntime({ pathname: '/chat/t-long' });

    // The last window with the button above it
    const recent = await screen.findByText('Recent question');
    expect(screen.queryByText('Beginning')).toBeNull();
    const button = await screen.findByRole('button', {
      name: 'Show earlier messages',
    });
    expect(
      button.compareDocumentPosition(recent) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();

    // The window fails: MC-1 and «Retry» with focus, the read entries stay
    await user.click(button);
    expect(
      await screen.findByText("Couldn't load earlier messages."),
    ).toBeInTheDocument();
    const retry = screen.getByRole('button', { name: 'Retry' });
    expect(retry).toHaveFocus();
    expect(screen.getByText('Recent answer')).toBeInTheDocument();

    // The retry asks for the same window and says it loads
    fail = false;
    await user.click(retry);
    expect(
      await screen.findByRole('button', {
        name: 'Loading earlier messages…',
      }),
    ).toBeInTheDocument();
    held.resolve();
    const start = await screen.findByText('Beginning');
    expect(earlierReads).toEqual(['beforeSeq=3', 'beforeSeq=3']);
    expect(
      start.compareDocumentPosition(screen.getByText('Recent question')) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    // The start of the history: no button any more
    await waitFor(() =>
      expect(
        screen.queryByRole('button', { name: 'Show earlier messages' }),
      ).toBeNull(),
    );
    expect(
      screen.queryByRole('button', { name: 'Loading earlier messages…' }),
    ).toBeNull();
  });

  // AC: AC-10.1 "…the conversation has «Decisions and failures» chosen…" and AC-10.2 "…«Off» is chosen, then there are no notifications about it…" (UI half: the choice is saved and shown)
  // AC: design-web KD-7 "After 204 the row in this tab shows the saved level… after an error the previous mark stays."
  // Catches: a row that waits for `summary` and shows the old level on page 2 of the list (KD-7); a mark moved before the answer
  //   and left wrong after a failure; a PUT to the wrong route or with the wrong body (the server would reject it with 400).
  it('AC-10.1 AC-10.2: the row keeps the old mark with MC-9 after an error and takes the saved level after 204', async () => {
    const thread = threadSummary({ id: 'a', title: 'Release plan' });
    let listReads = 0;
    let status = 500;
    const bodies: unknown[] = [];
    server.use(
      threadListHandler(() => {
        listReads += 1;
        return HttpResponse.json(threadList([thread]));
      }),
      http.put(
        `${API}/api/threads/a/notification-level`,
        async ({ request }) => {
          bodies.push(await request.json());
          return new HttpResponse(null, { status });
        },
      ),
    );
    const user = userEvent.setup();
    renderWithRuntime({ pathname: '/' });
    const history = screen.getByRole('navigation', { name: 'Chat history' });
    const levels = async (): Promise<HTMLElement[]> => {
      await user.click(
        await within(history).findByRole('button', {
          name: /Actions for chat “Release plan”/,
        }),
      );
      // The submenu opens from the keyboard: under jsdom a pointer never settles on a submenu's popup.
      (await screen.findByRole('menuitem', { name: 'Notifications' })).focus();
      await user.keyboard('{ArrowRight}');
      return screen.findAllByRole('menuitemradio');
    };
    const checkedLevel = (items: HTMLElement[]): (string | null)[] =>
      items
        .filter((item) => item.getAttribute('aria-checked') === 'true')
        .map((item) => item.textContent);
    const pick = async (items: HTMLElement[], name: string): Promise<void> => {
      const item = items.find((candidate) => candidate.textContent === name);
      if (item === undefined) throw new Error(`no level «${name}»`);
      item.focus();
      await user.keyboard('{Enter}');
    };

    // The save fails: MC-9, no «notifications off» on the row, the old level still marked
    let items = await levels();
    expect(checkedLevel(items)).toEqual(['Default · All events']);
    await pick(items, 'Off');
    expect(
      await screen.findByText(
        "Couldn't change notifications for this chat. Try again.",
      ),
    ).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());
    expect(
      within(history).getByRole('link', { name: 'Release plan' }),
    ).toBeInTheDocument();
    items = await levels();
    expect(checkedLevel(items)).toEqual(['Default · All events']);

    // 204: the row says «notifications off» and the submenu marks the level, with no list re-read
    status = 204;
    const readsBefore = listReads;
    await pick(items, 'Off');
    expect(
      await within(history).findByRole('link', {
        name: 'Release plan, notifications off',
      }),
    ).toBeInTheDocument();
    expect(checkedLevel(await levels())).toEqual(['Off']);
    expect(bodies).toEqual([{ level: 'off' }, { level: 'off' }]);
    expect(listReads).toBe(readsBefore);
  });
});
