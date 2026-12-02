// chat-shell / web-shell Integration Test — Design Doc: docs/features/chat-shell/design-web-shell.md (v1.10);
//   routes: docs/features/agent-platform/design-web.md (v1.1, Flow 1 «Failure handling»)
// File: shell.deleted-thread.int.test.tsx — Test Strategy, "Integration Tests (I)"
// Generated: 2026-10-30 | Budget Used: 10 skeletons in 7 files (design-mandated: Test Strategy lists 7 integration files; over the 3/5 per-part limit, see generation report), 0/2 E2E (L1 checklist instead)
// Budget after the plan merges: 10 tests in 7 files, all implemented — no it.todo left (plan section on the integration test budget).
// ROI = (Business Value x Frequency + Legal x 10 + Defect Detection) / 11 (integration cost total, integration-e2e-testing skill)
// Test Type: Integration (Vitest + RTL + MSW 2, jsdom, real assistant-ui runtime over the feed store)
//
// Harness (src/test/): renderWithRuntime(options) from '@/test/render-with-runtime'
//   mounts ChatRuntimeProvider + ChatShell with mocked next/navigation (controlled pathname, router spy) and a test
//   event source for LiveStore.
//   MSW server from '@/test/msw-server' (onUnhandledRequest: 'error'); fixtures from '@/test/fixtures'.
//   Page address in tests: jsdom url 'http://api.test' (vitest.config.ts); relative `/api/...` requests resolve against it. TZ = 'Europe/Berlin'.
// Mock boundary: network only (MSW) + the live event source + next/navigation (framework boundary). Runtime, stores,
//   adapters, ShellStatus, components — real. Do NOT mock features/shell/*, features/chat/threads-api-client.ts, features/chat/feed/*, lib/live/* or @assistant-ui/*.
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import {
  conversationWithTurns,
  threadList,
  threadSummary,
} from '@/test/fixtures';
import { server } from '@/test/msw-server';
import { renderWithRuntime } from '@/test/render-with-runtime';

const API = 'http://api.test';
/** The full suite loads the machine: the slow waits of this file get more than the default second. */
const SLOW = { timeout: 5_000 };

describe('Shell: sending into a thread deleted elsewhere (AC-08.5e, UXRD E-8 / TH-07 "Deleted while open")', () => {
  // AC-08.5e: "If a send got 404 THREAD_NOT_FOUND (the conversation was deleted in another tab), then the system shall
  //   keep the feed visible, show the notice «Chat deleted» / «It was deleted in another tab or window.»
  //   with the «New chat» button and without «Regenerate», and hide the composer."
  // Traces: PRD FR-06 / AC-16.1 (deleted thread does not "resurrect"); design-web.md Flow 1 «Failure handling»: 404
  //   THREAD_NOT_FOUND on POST /api/threads/:id/messages leaves no optimistic entry and turns the conversation «deleted»
  //   (FeedStore → ShellStatus 'deleted' → resolveMainView → ThreadComponents.DeletedNotice; Thread hides the composer).
  // EARS: If-then (404 THREAD_NOT_FOUND branch of POST /api/threads/:id/messages; other refusals = MC-27, covered by UC-2)
  // ROI: 2.1 | Business Value: 7 (no zombie thread, a clear dead end) | Frequency: 2 (multi-tab only) | Legal: false | Defect Detection: 9 (the 404 code must reach ShellStatus through the feed store)
  // Behavior: /chat/a open with history → send "One more question" → POST /api/threads/a/messages 404 { errorCode: 'THREAD_NOT_FOUND' }
  //   → after the feed an inline notice «Chat deleted» + «New chat» (no TH-08 block, no «Regenerate»);
  //   composer hidden; feed stays
  // Primary failure mode: the 404 is shown as the generic TH-08 block (or its English server text) instead of the notice,
  //   the composer stays, the feed disappears, or a silent POST /api/threads resurrects the thread
  // @category: edge-case
  // @dependency: FeedStore.send (404 → ShellStatus deleted), resolveMainView, Thread (composer hidden), DeletedNotice slot, MSW
  // @complexity: high
  it('AC-08.5e: 404 THREAD_NOT_FOUND on send shows the inline «Chat deleted» notice instead of the error block, hides the composer, keeps the feed', async () => {
    // Arrange
    const threadA = threadSummary({ id: 'a', title: 'Conversation A' });
    let sendCalls = 0;
    let createCalls = 0;
    server.use(
      http.get(`${API}/api/threads`, () =>
        HttpResponse.json(threadList([threadA])),
      ),
      http.get(`${API}/api/threads/a`, () => HttpResponse.json(threadA)),
      http.get(`${API}/api/threads/a/history`, () =>
        HttpResponse.json(
          conversationWithTurns(threadA, ['First question', 'First answer']),
        ),
      ),
      http.post(`${API}/api/threads/a/messages`, () => {
        sendCalls += 1;
        return HttpResponse.json(
          {
            statusCode: 404,
            message: 'Thread not found',
            error: 'Not Found',
            errorCode: 'THREAD_NOT_FOUND',
          },
          { status: 404 },
        );
      }),
      http.post(`${API}/api/threads`, () => {
        createCalls += 1;
        return HttpResponse.json(
          threadSummary({ id: 'resurrected', title: null }),
          { status: 201 },
        );
      }),
    );
    const user = userEvent.setup();
    const { container, router, setPathname } = renderWithRuntime({
      pathname: '/chat/a',
      pointer: 'fine',
    });
    await screen.findByText('First answer', {}, SLOW);

    // Act
    await user.type(
      screen.getByRole('textbox', { name: 'Message' }),
      'One more question{Enter}',
    );
    const title = await screen.findByText('Chat deleted', {}, SLOW);

    // Assert (notice, in place of the TH-08 block)
    const reason = screen.getByText('It was deleted in another tab or window.');
    expect(
      screen.getByText('First answer').compareDocumentPosition(title),
    ).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    // An inline notice in the feed, not a screen: h2 under the page h1 (design ThreadNotice `deleted`).
    expect(
      screen.queryByRole('heading', { level: 1, name: 'Chat deleted' }),
    ).toBeNull();
    expect(
      screen.getByRole('heading', { level: 2, name: 'Chat deleted' }),
    ).toBe(title);
    expect(screen.getByRole('alert')).toBe(reason);
    const notice = title.closest<HTMLElement>('section');
    if (notice === null)
      throw new Error('«Chat deleted» is not inside its notice section');
    const newChat = within(notice).getByRole('button', { name: 'New chat' });
    expect(newChat).toHaveAccessibleDescription(
      'It was deleted in another tab or window.',
    );
    expect(
      screen.queryAllByRole('button', { name: 'Regenerate' }),
    ).toHaveLength(0);
    expect(container).not.toHaveTextContent(/Couldn't get a reply/);
    expect(container).not.toHaveTextContent('Thread not found');
    expect(container.querySelector('[data-slot="message-error"]')).toBeNull();

    // Assert (feed and composer)
    expect(screen.queryByRole('textbox', { name: 'Message' })).toBeNull();
    for (const text of ['First question', 'First answer']) {
      expect(screen.getByText(text)).toBeInTheDocument();
    }
    // Focus was in the composer that is now hidden: it moves to «New chat» (UXRD 7.4).
    expect(newChat).toHaveFocus();

    // Assert (no resurrection)
    expect(sendCalls).toBe(1);
    expect(createCalls).toBe(0);

    // Act 2
    await user.click(newChat);

    // Assert 2
    expect(router.push).toHaveBeenCalledWith('/');
    setPathname('/');
    expect(
      await screen.findByText('How can I help?', {}, SLOW),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('textbox', { name: 'Message' }),
    ).toBeInTheDocument();
  });
});
