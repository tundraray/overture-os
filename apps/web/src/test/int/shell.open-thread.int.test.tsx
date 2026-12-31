import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it, onTestFinished } from 'vitest';

import { threadList, threadSummary } from '@overture-os/contracts/testing';

import { conversationWithTurns, deferred } from '@/test/fixtures';
import { server, threadListHandler } from '@/test/msw-server';
import { renderWithRuntime } from '@/test/render-with-runtime';

const API = 'http://api.test';

describe('Shell: opening a thread by URL', () => {
  it('a direct link shows the feed skeleton, not the welcome, while the thread is resolving; a 404 then shows «Chat not found» with focus on its h1', async () => {
    // Arrange
    server.use(threadListHandler(() => HttpResponse.json(threadList([]))));
    const fetchGate = deferred();
    const fetchStarted = deferred();

    server.use(
      http.get(`${API}/api/threads/x`, async () => {
        fetchStarted.resolve();
        await fetchGate.promise;
        return HttpResponse.json(
          {
            statusCode: 404,
            message: 'Thread not found',
            errorCode: 'THREAD_NOT_FOUND',
          },
          { status: 404 },
        );
      }),
    );

    // No handler for GET /api/threads/x/history or any POST: such a request fails the test (onUnhandledRequest: 'error').
    const requests: string[] = [];

    const recordRequest = ({ request }: { request: Request }) => {
      requests.push(`${request.method} ${new URL(request.url).pathname}`);
    };

    server.events.on('request:start', recordRequest);

    onTestFinished(() => {
      server.events.removeListener('request:start', recordRequest);
    });

    const user = userEvent.setup();
    renderWithRuntime({ pathname: '/chat/x' });

    // Act: GET /api/threads/x is held
    await fetchStarted.promise;

    // Assert (while pending)
    expect(
      await screen.findByRole('status', { name: 'Loading chat…' }),
    ).toBeInTheDocument();

    expect(screen.queryByText('How can I help?')).toBeNull();

    const composer = screen.getByRole('textbox', { name: 'Message' });
    await user.type(composer, 'Hello');
    expect(composer).toHaveValue('Hello');
    expect(screen.getByRole('button', { name: 'Send' })).toBeDisabled();
    await user.keyboard('{Enter}');

    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 50));
    });

    expect(composer).toHaveValue('Hello');
    expect(requests.filter((entry) => entry.startsWith('POST '))).toEqual([]);

    // Act: release the 404
    fetchGate.resolve();

    const heading = await screen.findByRole('heading', {
      level: 1,
      name: 'Chat not found',
    });

    // Assert (after the 404)
    expect(
      screen.getByText('It may have been deleted, or the link is wrong.'),
    ).toBeInTheDocument();

    const notice = screen.getByRole('region', { name: 'Chat not found' });

    expect(
      within(notice).getByRole('button', { name: 'New chat' }),
    ).toBeInTheDocument();

    await waitFor(() => expect(heading).toHaveFocus());
    expect(screen.queryByRole('textbox', { name: 'Message' })).toBeNull();
    expect(screen.queryByText('Thread not found')).toBeNull();
    expect(screen.queryByText('How can I help?')).toBeNull();
    expect(screen.queryByRole('status', { name: 'Loading chat…' })).toBeNull();

    const pageTitle = screen
      .getAllByRole('heading', { level: 1 })
      .find((h) => h !== heading);

    expect(pageTitle).toHaveTextContent('');
    expect(pageTitle).not.toHaveAttribute('aria-busy');
    expect(requests.filter((entry) => entry.startsWith('POST '))).toEqual([]);
  });

  it('2 (F5): the welcome never appears when the list resolves after the history', async () => {
    // Arrange
    const listGate = deferred();
    const messagesStarted = deferred();
    const messagesGate = deferred();

    server.use(
      threadListHandler(async () => {
        await listGate.promise;
        return HttpResponse.json(
          threadList([threadSummary({ id: 'x', title: 'Report' })]),
        );
      }),
      http.get(`${API}/api/threads/x`, () =>
        HttpResponse.json(threadSummary({ id: 'x', title: 'Report' })),
      ),
      http.get(`${API}/api/threads/x/history`, async () => {
        messagesStarted.resolve();
        await messagesGate.promise;
        return HttpResponse.json(
          conversationWithTurns(threadSummary({ id: 'x', title: 'Report' }), [
            'Question',
            'Reply',
          ]),
        );
      }),
    );

    const seenWelcome: string[] = [];
    const skeletonGoneEarly: string[] = [];
    const { container } = renderWithRuntime({ pathname: '/chat/x' });

    const record = () => {
      const text = container.textContent ?? '';
      if (text.includes('How can I help?')) seenWelcome.push(text);
      if (!text.includes('Reply') && !text.includes('Loading chat…')) {
        skeletonGoneEarly.push(text);
      }
    };

    record();
    const observer = new MutationObserver(record);

    observer.observe(container, {
      subtree: true,
      childList: true,
      characterData: true,
    });

    onTestFinished(() => observer.disconnect());

    // Act: the history load is in flight while the list is held; the history answers first, then the list
    await messagesStarted.promise;

    expect(
      await screen.findByRole('status', { name: 'Loading chat…' }),
    ).toBeInTheDocument();

    messagesGate.resolve();
    await screen.findByText('Reply');
    listGate.resolve();
    const history = screen.getByRole('navigation', { name: 'Chat history' });
    const link = await within(history).findByRole('link', { name: 'Report' });

    // Assert
    expect(seenWelcome).toEqual([]);
    expect(skeletonGoneEarly).toEqual([]);
    expect(screen.getByText('Question')).toBeInTheDocument();
    expect(screen.getByText('Reply')).toBeInTheDocument();
    expect(screen.queryByRole('status', { name: 'Loading chat…' })).toBeNull();
    await waitFor(() => expect(link).toHaveAttribute('aria-current', 'page'));
  });

  it("invalid history shows «Couldn't load the chat»; «Retry» loads the messages", async () => {
    // Arrange
    let messageCalls = 0;

    server.use(
      threadListHandler(() =>
        HttpResponse.json(
          threadList([threadSummary({ id: 'x', title: 'Report' })]),
        ),
      ),
      // The runtime resolves the URL thread before page 1 arrives.
      http.get(`${API}/api/threads/x`, () =>
        HttpResponse.json(threadSummary({ id: 'x', title: 'Report' })),
      ),
      http.get(`${API}/api/threads/x/history`, () => {
        messageCalls += 1;

        if (messageCalls === 1) {
          return HttpResponse.json({
            thread: { id: 'x' },
            entries: [{ seq: 1, kind: 'robot' }],
          });
        }

        return HttpResponse.json(
          conversationWithTurns(threadSummary({ id: 'x', title: 'Report' }), [
            'Question',
            'Reply',
          ]),
        );
      }),
    );

    const user = userEvent.setup();
    renderWithRuntime({ pathname: '/chat/x' });

    const heading = await screen.findByRole('heading', {
      level: 1,
      name: "Couldn't load the chat",
    });

    // Assert (before retry)
    expect(
      screen.getByText('Check your connection and try again.'),
    ).toBeInTheDocument();

    const notice = screen.getByRole('region', {
      name: "Couldn't load the chat",
    });

    expect(
      within(notice).getByRole('button', { name: 'New chat' }),
    ).toBeInTheDocument();

    const retry = within(notice).getByRole('button', { name: 'Retry' });
    expect(screen.queryByText('How can I help?')).toBeNull();
    const history = screen.getByRole('navigation', { name: 'Chat history' });

    expect(
      within(history).getByRole('link', { name: 'Report' }),
    ).toHaveAttribute('href', '/chat/x');

    // Act: retry
    await user.click(retry);
    await screen.findByText('Reply');

    // Assert (after retry)
    expect(messageCalls).toBe(2);
    expect(screen.getByText('Question')).toBeInTheDocument();
    expect(heading).not.toBeInTheDocument();

    expect(
      screen.queryByRole('heading', { name: "Couldn't load the chat" }),
    ).toBeNull();

    expect(
      within(history).getByRole('link', { name: 'Report' }),
    ).toBeInTheDocument();
  });

  // a conversation with an unread answer opens with «New messages» before that answer
  //   (not before the user's own message in the range), and the shown feed raises its mark to the last entry.
  // Fails when: the mark is not sent, or the divider stands before the user's own message or is missing.
  it('an unread answer opens behind «New messages» and the feed sends PUT seen with the last number', async () => {
    // Arrange: seq 1 «Question», 2 «Reply», 3 «One more question» (own), 4 «New reply»; seen through 2
    const thread = threadSummary({ id: 'x', title: 'Report' });
    const marks: unknown[] = [];

    server.use(
      threadListHandler(() => HttpResponse.json(threadList([thread]))),
      http.get(`${API}/api/threads/x`, () => HttpResponse.json(thread)),
      http.get(`${API}/api/threads/x/history`, () =>
        HttpResponse.json({
          ...conversationWithTurns(thread, [
            'Question',
            'Reply',
            'One more question',
            'New answer',
          ]),
          seenThroughSeq: 2,
        }),
      ),
      http.put(`${API}/api/threads/x/seen`, async ({ request }) => {
        marks.push(await request.json());
        return new HttpResponse(null, { status: 204 });
      }),
    );

    renderWithRuntime({ pathname: '/chat/x' });

    // Act
    const divider = await screen.findByText('New messages');

    // Assert
    const follows = (text: string) =>
      divider.compareDocumentPosition(screen.getByText(text)) &
      Node.DOCUMENT_POSITION_FOLLOWING;

    expect(follows('New answer')).toBeTruthy();
    expect(follows('One more question')).toBeFalsy();
    await waitFor(() => expect(marks).toEqual([{ throughSeq: 4 }]));
  });
});
