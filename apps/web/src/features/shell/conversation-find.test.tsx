import { createSearchStore } from '@overture-os/client';
import {
  ConversationFind,
  ConversationFindButton,
  openConversationFind,
} from '@overture-os/ui';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import { conversationMatch } from '@overture-os/contracts/testing';
import { searchResponse } from '@/test/fixtures';
import { render, screen, waitFor } from '@/test/render';

it('keeps focus in the field at the earliest match and restores the opener on Escape', async () => {
  const threadId = 't-1';
  const store = createSearchStore({
    api: {
      searchConversations: vi
        .fn()
        .mockResolvedValue(
          searchResponse([
            conversationMatch({ threadId, seq: 4 }),
            conversationMatch({ threadId, seq: 2 }),
          ]),
        ),
    },
  });
  const user = userEvent.setup();
  render(
    <>
      <ConversationFindButton
        shortcut="Ctrl+F"
        onClick={() => openConversationFind(store, threadId)}
      />
      <ConversationFind
        store={store}
        threadId={threadId}
        focusFallback={vi.fn()}
      />
    </>,
  );
  const opener = screen.getByRole('button', { name: 'Find in conversation' });
  await user.click(opener);
  const field = screen.getByRole('searchbox');
  await waitFor(() => expect(field).toHaveFocus());
  await user.type(field, 'payment');
  await screen.findByText('Match 1 of 2');

  const previous = screen.getByRole('button', { name: 'Previous match' });
  await user.click(previous);
  expect(previous).toBeDisabled();
  expect(field).toHaveFocus();
  await user.keyboard('{Shift>}{Enter}{/Shift}');
  expect(screen.getByText('Match 1 of 2')).toBeInTheDocument();
  await user.keyboard('{Escape}');
  expect(screen.queryByRole('searchbox')).toBeNull();
  expect(opener).toHaveFocus();
});
