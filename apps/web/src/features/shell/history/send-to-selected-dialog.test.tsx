import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import { threadsApiClient } from '@/features/chat/threads-api-client';
import { ApiRequestError } from '@/lib/api/api-request';
import { render, screen, waitFor } from '@/test/render';
import { ShellServicesProvider } from '@/test/shell-services';
import type { MessageRecipient } from './message-recipients';
import { SendToSelectedDialog } from './send-to-selected-dialog';

const recipient = (id: string): MessageRecipient => ({
  id,
  remoteId: id,
  title: `Conversation ${id}`,
  activityAt: 0,
  forkable: true,
  origin: null,
  state: null,
  answered: false,
  titleSetByHand: false,
  notificationLevel: null,
});

afterEach(() => {
  vi.restoreAllMocks();
});

// A repeat under another key, or to a conversation that has the message, would post it twice; one key for two
// conversations would leave the second without it.
it('sends again only to the conversation that refused, with the same text and key', async () => {
  const user = userEvent.setup();
  let refused = false;
  const send = vi
    .spyOn(threadsApiClient, 'sendThreadMessage')
    .mockImplementation((threadId) => {
      if (threadId !== 'b' || refused)
        return Promise.resolve({ messageId: 'm-1' });
      refused = true;
      return Promise.reject(
        new ApiRequestError({
          kind: 'network',
          method: 'POST',
          path: `/api/threads/${threadId}/messages`,
        }),
      );
    });
  render(
    <SendToSelectedDialog
      selected={{
        recipients: [recipient('a'), recipient('b'), recipient('c')],
        trainings: 0,
      }}
      onSent={vi.fn()}
      onClosed={vi.fn()}
      finalFocus={() => null}
    />,
    { wrapper: ShellServicesProvider },
  );

  const field = screen.getByRole('textbox', { name: 'Message' });
  await user.type(field, 'Status update, please');
  await user.click(screen.getByRole('button', { name: 'Send' }));

  expect(await screen.findByRole('alert')).toHaveTextContent(
    "The message didn't reach 1 of 3 conversations.",
  );
  await user.type(field, ' now');
  await user.click(screen.getByRole('button', { name: 'Try again' }));
  await waitFor(() =>
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument(),
  );

  const sentTo = (threadId: string) =>
    send.mock.calls.filter(([id]) => id === threadId);
  expect(sentTo('a')).toHaveLength(1);
  expect(sentTo('c')).toHaveLength(1);
  const [first, repeat] = sentTo('b');
  expect(first?.[1]).toBe('Status update, please');
  expect(repeat).toEqual(first);
  const keys = ['a', 'b', 'c'].map((threadId) => sentTo(threadId)[0]?.[2]);
  expect(new Set(keys).size).toBe(3);
});
