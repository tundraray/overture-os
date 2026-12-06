// chat-shell / web-shell Integration Test — Design Doc: docs/features/chat-shell/design-web-shell.md (v1.9)
// File: shell.delete-open-thread.int.test.tsx — Test Strategy, "Integration Tests (I)"
// Generated: 2026-10-30 | Budget Used: 10 skeletons in 7 files (design-mandated: Test Strategy lists 7 integration files; over the 3/5 per-part limit, see generation report), 0/2 E2E (L1 checklist instead)
// Budget after the plan merges: 10 tests in 7 files, all implemented — no it.todo left (plan section on the integration test budget).
// ROI = (Business Value x Frequency + Legal x 10 + Defect Detection) / 11 (integration cost total, integration-e2e-testing skill)
// Test Type: Integration (Vitest + RTL + MSW 2, jsdom, real assistant-ui runtime over the feed store)
//
// Harness (src/test/): renderWithRuntime(options) from '@/test/render-with-runtime'
//   mounts ChatRuntimeProvider + ChatShell with mocked next/navigation (controlled pathname, router spy) and a test
//   event source for LiveStore.
//   options.pointer: 'fine' | 'coarse' drives the matchMedia('(pointer: fine)') polyfill from src/test/setup.ts.
//   MSW server from '@/test/msw-server' (onUnhandledRequest: 'error'); fixtures from '@/test/fixtures'.
//   Page address in tests: jsdom url 'http://api.test' (vitest.config.ts); relative `/api/...` requests resolve against it. TZ = 'Europe/Berlin'.
// Mock boundary: network only (MSW) + the live event source + next/navigation (framework boundary). Runtime, stores,
//   adapters, ShellStatus, url-sync, components, sonner Toaster — real. Do NOT mock features/shell/*, features/chat/threads-api-client.ts, features/chat/feed/*, lib/live/*
//   or @assistant-ui/*.
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { toast } from 'sonner';
import { afterEach, describe, expect, it } from 'vitest';
import {
  conversationWithTurns,
  threadList,
  threadSummary,
} from '@/test/fixtures';
import { server, threadListHandler } from '@/test/msw-server';
import { renderWithRuntime } from '@/test/render-with-runtime';
import type { TestMedia } from '@/test/setup';

const API = 'http://api.test';

afterEach(() => {
  window.history.replaceState(null, '', '/');
  // sonner keeps its toasts in a module store: a row's «Chat deleted» must not reach the next row's Toaster.
  toast.dismiss();
});

describe('Shell: deleting the open thread (FR-06, AC-06.2)', () => {
  // AC-06.2: "When deleting the open conversation is confirmed, the system shall remove it from the list, replace the URL with /
  //   (without a new history entry), show the welcome, focus by the pointer rule."
  // EARS: When (event: delete confirmed for the open thread). The pointer rule is a pure rule proven once by focus.test.ts (U) and
  //   AC-03.1 (C); this skeleton proves only that the delete path is wired to it, so the two pointer types are table rows of ONE test.
  // ROI: 3.7 | Business Value: 8 (destructive action must land the user somewhere sane) | Frequency: 4 | Legal: false | Defect Detection: 9 (url-sync must replace, not push)
  // Behavior: /chat/a open → «⋯» → «Delete» → confirm «Delete» in the alertdialog → DELETE /api/threads/a (204)
  //   → link a gone, router.replace('/') (not push), after pathname '/' → «How can I help?», toast «Chat deleted»,
  //   focus by pointer type
  // Primary failure mode: URL stays /chat/a, router.push adds a history entry (Back returns to the deleted thread), the list
  //   keeps the thread, or focus falls to <body> (or the composer on a touch device, popping up the keyboard)
  // @category: core-functionality
  // @dependency: ThreadHistoryItem, DeleteThreadDialog, ThreadListAdapter.delete, url-sync (syncUrlWithThread), focusAfterNewChat, ChatHeader (HD-03), sonner, MSW
  // @complexity: high
  // Table rows (implement with it.each):
  //   | pointer  | expected document.activeElement                                                                |
  //   | 'fine'   | textbox "Message" (composer)                                                                    |
  //   | 'coarse' | heading level 1 named "New chat" (header HD-03, sr-only, data-shell-focus="page-title"); not the composer |
  it.each<{ pointer: TestMedia['pointer']; focused: string }>([
    { pointer: 'fine', focused: 'composer' },
    { pointer: 'coarse', focused: 'header h1' },
  ])(
    'AC-06.2: deleting the open thread removes it, replaces the URL with /, shows the welcome and moves focus by pointer type ($pointer → $focused)',
    async ({ pointer }) => {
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
          HttpResponse.json(
            threadSummary({ id: 'a', title: 'Conversation A' }),
          ),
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
        pointer,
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
      if (pointer === 'fine') {
        await waitFor(() => expect(composer).toHaveFocus());
      } else {
        await waitFor(() =>
          expect(
            screen.getByRole('heading', { level: 1, name: 'New chat' }),
          ).toHaveFocus(),
        );
        expect(composer).not.toHaveFocus();
      }
      expect(deleteCalls).toEqual(['a']);
    },
  );
});
