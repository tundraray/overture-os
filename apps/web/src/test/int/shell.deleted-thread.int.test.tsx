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
//   adapters, ShellStatus, components — real. Do NOT mock features/shell/*, @overture-os/client, features/chat/feed/* or @assistant-ui/*.
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';

import { threadList, threadSummary } from '@overture-os/contracts/testing';

import { conversationWithTurns } from '@/test/fixtures';
import { server, threadListHandler } from '@/test/msw-server';
import { renderWithRuntime } from '@/test/render-with-runtime';

const API = 'http://api.test';

describe('Shell: sending into a conversation that is gone', () => {
  // Catches: the 404 shown as an ordinary send error over a feed that must not stay on screen, the typed text lost, or
  //   a silent POST /api/threads that brings the conversation back.
  it('a 404 on send replaces the feed with «Chat not found», which gives the unsent text back', async () => {
    // Arrange
    const threadA = threadSummary({ id: 'a', title: 'Conversation A' });
    let sendCalls = 0;
    let createCalls = 0;
    server.use(
      threadListHandler(() => HttpResponse.json(threadList([threadA]))),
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
    const { router, setPathname } = renderWithRuntime({
      pathname: '/chat/a',
      pointer: 'fine',
    });
    await screen.findByText('First answer');

    // Act
    await user.type(
      screen.getByRole('textbox', { name: 'Message' }),
      'One more question{Enter}',
    );

    // Assert
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Chat not found' }),
    ).toHaveFocus();
    expect(screen.queryByText('First answer')).toBeNull();
    expect(screen.queryByRole('textbox', { name: 'Message' })).toBeNull();
    await user.click(
      screen.getByRole('button', { name: 'Copy what you typed' }),
    );
    expect(await screen.findByRole('button', { name: 'Copied' })).toBeVisible();
    expect(await navigator.clipboard.readText()).toBe('One more question');

    // Assert (no resurrection)
    expect(sendCalls).toBe(1);
    expect(createCalls).toBe(0);

    // Act 2
    await user.click(
      within(screen.getByRole('region', { name: 'Chat not found' })).getByRole(
        'button',
        { name: 'New chat' },
      ),
    );

    // Assert 2
    expect(router.push).toHaveBeenCalledWith('/');
    setPathname('/');
    expect(await screen.findByText('How can I help?')).toBeInTheDocument();
    expect(
      screen.getByRole('textbox', { name: 'Message' }),
    ).toBeInTheDocument();
  });
});
