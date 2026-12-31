import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';

import { threadList, threadSummary } from '@overture-os/contracts/testing';

import { conversationWithTurns } from '@/test/fixtures';
import { server } from '@/test/msw-server';
import { renderWithRuntime } from '@/test/render-with-runtime';
import { threadListHandler } from '@/test/web-handlers';

const API = 'http://api.test';

describe('Shell: opening a thread by URL', () => {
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
