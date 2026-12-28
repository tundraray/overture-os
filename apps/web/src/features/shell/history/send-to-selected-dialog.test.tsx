import userEvent from '@testing-library/user-event';
import { Activity } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { threadsApiClient } from '@/features/chat/threads-api-client';
import { ApiRequestError } from '@/lib/api/api-request';
import { act, render, screen, waitFor } from '@/test/render';
import { ShellServicesProvider } from '@/test/shell-services';
import type { MessageRecipient } from '@overture-os/client';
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
  const pending = Promise.withResolvers<never>();
  let refused = false;
  const send = vi
    .spyOn(threadsApiClient, 'sendThreadMessage')
    .mockImplementation((threadId) => {
      if (threadId !== 'b' || refused)
        return Promise.resolve({ messageId: 'm-1' });
      refused = true;
      return pending.promise;
    });
  const dialog = (
    <SendToSelectedDialog
      selected={{
        recipients: [recipient('a'), recipient('b'), recipient('c')],
        trainings: 0,
      }}
      onSent={vi.fn()}
      onClosed={vi.fn()}
      finalFocus={() => null}
    />
  );
  const { rerender } = render(<Activity mode="visible">{dialog}</Activity>, {
    wrapper: ShellServicesProvider,
  });

  const field = screen.getByRole('textbox', { name: 'Message' });
  await user.type(field, 'Status update, please');
  await user.keyboard('{Control>}{Enter}{/Control}');
  expect(send).toHaveBeenCalledTimes(3);

  rerender(<Activity mode="hidden">{dialog}</Activity>);
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  await user.keyboard('{Tab}{Control>}{Enter}{/Control}');
  expect(send).toHaveBeenCalledTimes(3);
  await act(async () => {
    pending.reject(
      new ApiRequestError({
        kind: 'network',
        method: 'POST',
        path: '/api/threads/b/messages',
      }),
    );
    await pending.promise.catch(() => {});
  });
  rerender(<Activity mode="visible">{dialog}</Activity>);

  expect(await screen.findByRole('alert')).toHaveTextContent(
    "The message didn't reach 1 of 3 conversations.",
  );
  const restored = screen.getByRole('textbox', { name: 'Message' });
  expect(restored).toHaveValue('Status update, please');
  await user.type(restored, ' now');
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
