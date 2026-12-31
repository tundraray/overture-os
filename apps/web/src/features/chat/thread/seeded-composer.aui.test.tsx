import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it, onTestFinished } from 'vitest';

import { threadList, threadSummary } from '@overture-os/contracts/testing';
import { createTestLiveSource } from '@overture-os/ui/testing';

import { conversationWithTurns } from '@/test/fixtures';
import { server, threadListHandler } from '@/test/msw-server';
import { renderWithRuntime } from '@/test/render-with-runtime';

const API = 'http://api.test';

const field = (): HTMLElement =>
  screen.getByRole('textbox', { name: 'Message' });

function serveConversation(): void {
  const thread = threadSummary({ id: 'a', title: 'Conversation A' });

  server.use(
    threadListHandler(() => HttpResponse.json(threadList([thread]))),
    http.get(`${API}/api/threads/a`, () => HttpResponse.json(thread)),
    http.get(`${API}/api/threads/a/history`, () =>
      HttpResponse.json(conversationWithTurns(thread, ['Hello', 'Done.'])),
    ),
  );
}

describe('SeededComposer - leaving a conversation for a new chat', () => {
  // Catches: the new chat's empty field saved as the draft of the conversation just left.
  it('the conversation keeps its draft after a reload, and the new chat only its own text', async () => {
    serveConversation();
    const user = userEvent.setup();
    const shell = renderWithRuntime({ pathname: '/chat/a' });
    await screen.findByText('Done.');
    await user.type(field(), 'Unsent draft');

    await user.click(
      screen.getAllByRole('button', { name: 'New chat' })[0] as HTMLElement,
    );

    shell.setPathname('/');
    await screen.findByText('How can I help?');
    await waitFor(() => expect(field()).toHaveValue(''));
    await user.type(field(), 'New idea');
    shell.unmount();

    const conversation = renderWithRuntime({ pathname: '/chat/a' });
    await screen.findByText('Done.');
    await waitFor(() => expect(field()).toHaveValue('Unsent draft'));
    conversation.unmount();

    renderWithRuntime({ pathname: '/' });
    await waitFor(() => expect(field()).toHaveValue('New idea'));
  });

  // Catches: the draft lost when the new chat opens from an address that names no conversation: the runtime still
  // holds the one with the draft.
  it('the conversation keeps its draft when the new chat opens from a chat that is not found', async () => {
    serveConversation();

    server.use(
      http.get(`${API}/api/threads/missing`, () =>
        HttpResponse.json(
          { statusCode: 404, message: 'Thread not found' },
          { status: 404 },
        ),
      ),
    );

    const user = userEvent.setup();
    const shell = renderWithRuntime({ pathname: '/chat/a' });
    await screen.findByText('Done.');
    await user.type(field(), 'Unsent draft');

    shell.setPathname('/chat/missing');
    await screen.findByText('Chat not found');
    shell.setPathname('/');
    await screen.findByText('How can I help?');
    await waitFor(() => expect(field()).toHaveValue(''));
    shell.unmount();

    renderWithRuntime({ pathname: '/chat/a' });
    await screen.findByText('Done.');
    await waitFor(() => expect(field()).toHaveValue('Unsent draft'));
  });
});

/**
 * Collects every text React puts in the message field: it repeats the value as the field's text content, and the
 * observer reports each change, a text wiped before the next paint too.
 */
function recordShownTexts(): string[] {
  const shown: string[] = [];

  const observer = new MutationObserver((changes) => {
    for (const { addedNodes } of changes) {
      for (const node of addedNodes) shown.push(node.textContent ?? '');
    }
  });

  observer.observe(field(), { childList: true });
  onTestFinished(() => observer.disconnect());
  return shown;
}

describe('SeededComposer - a refused first message', () => {
  // Catches: the text returned to the conversation about to be removed, wiped with it and returned to the new chat
  // again; or what was typed after the send lost.
  it('its text comes back to the new chat once, before what was typed after the send', async () => {
    const live = createTestLiveSource();
    let refuse = (): void => {};

    const refused = new Promise<void>((resolve) => {
      refuse = resolve;
    });

    const created = threadSummary({ id: 't-1', title: null });

    server.use(
      threadListHandler(() => HttpResponse.json(threadList([]))),
      http.post(`${API}/api/threads`, () =>
        HttpResponse.json(created, { status: 201 }),
      ),
      http.get(`${API}/api/threads/t-1`, () => HttpResponse.json(created)),
      http.post(`${API}/api/threads/t-1/messages`, async () => {
        await refused;
        return HttpResponse.json(
          {
            statusCode: 409,
            message: 'Start refused',
            errorCode: 'START_REFUSED',
            reason: 'model_not_allowed',
            model: 'anthropic/claude-haiku-5-5',
          },
          { status: 409 },
        );
      }),
    );

    const user = userEvent.setup();
    const shell = renderWithRuntime({ pathname: '/', liveSource: live });
    shell.router.replace.mockImplementation((path) => shell.setPathname(path));
    await user.type(field(), 'Make a plan{Enter}');
    await waitFor(() => expect(window.location.pathname).toBe('/chat/t-1'));
    shell.setPathname('/chat/t-1');
    live.emit('ready', {});
    await waitFor(() => expect(field()).toHaveValue(''));
    await user.type(field(), 'And a budget');
    const shown = recordShownTexts();

    refuse();

    await waitFor(() =>
      expect(field()).toHaveValue('Make a plan\nAnd a budget'),
    );

    expect(
      await screen.findByText(
        "The Haiku model isn't available to you — the chat didn't start",
      ),
    ).toBeVisible();

    expect(shown.filter((text) => text.includes('Make a plan'))).toEqual([
      'Make a plan\nAnd a budget',
    ]);
  });
});
