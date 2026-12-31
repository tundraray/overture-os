import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it, onTestFinished } from 'vitest';

import type { ConversationView } from '@overture-os/contracts';
import {
  conversationView,
  historyEntry,
  threadList,
  threadSummary,
} from '@overture-os/contracts/testing';

import { deferred } from '@/test/fixtures';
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

describe('live-feed web', () => {
  it("an entry of the open thread re-reads only its feed; another thread's state re-reads only the list", async () => {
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
              cli: null,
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

  it('the last window opens with the load-earlier button; a failure shows the error with retry, and the retry puts the earlier window above', async () => {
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

  it('the row keeps the old mark with the error after an error and takes the saved level after 204', async () => {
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
