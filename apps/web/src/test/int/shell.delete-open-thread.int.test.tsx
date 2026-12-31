import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { toast } from 'sonner';
import { afterEach, describe, expect, it } from 'vitest';

import { threadList, threadSummary } from '@overture-os/contracts/testing';

import { conversationWithTurns } from '@/test/fixtures';
import { server } from '@/test/msw-server';
import { renderWithRuntime } from '@/test/render-with-runtime';
import { threadListHandler } from '@/test/web-handlers';

const API = 'http://api.test';

afterEach(() => {
  window.history.replaceState(null, '', '/');
  // sonner keeps its toasts in a module store: a row's «Chat deleted» must not reach the next row's Toaster.
  toast.dismiss();
});

describe('Shell: deleting the open thread', () => {
  // "When deleting the open conversation is confirmed, the system shall remove it from the list, replace the URL with /
  //   (without a new history entry), show the welcome, focus by the pointer rule."
  // EARS: When (event: delete confirmed for the open thread). The pointer rule is a pure rule proven once by
  // focus.test.ts (U) and
  //   1 (C); this test proves only that the delete path is wired to it.
  // ROI: 3.7 | Business Value: 8 (destructive action must land the user somewhere sane) | Frequency: 4 | Legal: false |
  // Defect Detection: 9 (url-sync must replace, not push)
  // Behavior: /chat/a open → «⋯» → «Delete» → confirm «Delete» in the alertdialog → DELETE /api/threads/a (204)
  //   → link a gone, router.replace('/') (not push), after pathname '/' → «How can I help?», toast «Chat deleted»,
  //   focus by pointer type
  // Primary failure mode: URL stays /chat/a, router.push adds a history entry (Back returns to the deleted thread), the
  // list
  //   keeps the thread, or focus falls to <body> (or the composer on a touch device, popping up the keyboard)
  // @category: core-functionality
  // @dependency: ThreadHistoryItem, DeleteThreadDialog, ThreadListAdapter.delete, url-sync (syncUrlWithThread),
  // focusAfterNewChat, ChatHeader, sonner, MSW
  // @complexity: high
  it('deleting the open thread removes it, replaces the URL with /, shows the welcome and moves focus to the composer', async () => {
    // Arrange
    const deleteCalls: string[] = [];

    server.use(
      threadListHandler(() =>
        HttpResponse.json(
          threadList([
            threadSummary({ id: 'a', title: 'Conversation A' }),
            threadSummary({ id: 'b', title: 'Conversation B' }),
          ]),
        ),
      ),
      http.get(`${API}/api/threads/a`, () =>
        HttpResponse.json(threadSummary({ id: 'a', title: 'Conversation A' })),
      ),
      http.get(`${API}/api/threads/a/history`, () =>
        HttpResponse.json(
          conversationWithTurns(
            threadSummary({ id: 'a', title: 'Conversation A' }),
            ['Question', 'Reply'],
          ),
        ),
      ),
      http.delete(`${API}/api/threads/:id`, ({ params }) => {
        deleteCalls.push(String(params.id));
        return new HttpResponse(null, { status: 204 });
      }),
    );

    // The browser address bar as a load of /chat/a leaves it; the mocked router never touches window.location.
    window.history.replaceState(null, '', '/chat/a');
    const user = userEvent.setup();

    const { router, setPathname } = renderWithRuntime({
      pathname: '/chat/a',
      pointer: 'fine',
    });

    const historyLengthBefore = window.history.length;
    const history = screen.getByRole('navigation', { name: 'Chat history' });

    await waitFor(() =>
      expect(
        within(history).getByRole('link', { name: 'Conversation A' }),
      ).toHaveAttribute('aria-current', 'page'),
    );

    await screen.findByText('Reply');

    // Act
    await user.click(
      within(history).getByRole('button', {
        name: 'Actions for chat “Conversation A”',
      }),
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
    await waitFor(() => expect(router.replace).toHaveBeenCalledWith('/'));
    setPathname('/');

    // Assert
    await waitFor(() => expect(deleteCalls).toEqual(['a']));

    await waitFor(() =>
      expect(
        within(history).queryByRole('link', { name: 'Conversation A' }),
      ).toBeNull(),
    );

    expect(
      within(history).getByRole('link', { name: 'Conversation B' }),
    ).toBeInTheDocument();

    expect(router.push).not.toHaveBeenCalled();
    expect(window.history.length).toBe(historyLengthBefore);
    expect(await screen.findByText('How can I help?')).toBeVisible();
    expect(await screen.findByText('Chat deleted')).toBeVisible();
    const composer = screen.getByRole('textbox', { name: 'Message' });
    await waitFor(() => expect(composer).toHaveFocus());
    expect(deleteCalls).toEqual(['a']);
  });
});
