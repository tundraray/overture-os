import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';

import { threadList, threadSummary } from '@overture-os/contracts/testing';

import { conversationWithTurns } from '@/test/fixtures';
import { server } from '@/test/msw-server';
import { renderWithRuntime } from '@/test/render-with-runtime';
import { threadListHandler } from '@/test/web-handlers';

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
