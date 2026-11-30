import { render, screen } from '@/test/render';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { ThreadNotice } from './thread-notice';

describe('ThreadNotice — TH-06 / TH-07 (AC-04.3, AC-02.5)', () => {
  it('not-found: «Chat not found» with its reason and «New chat»; focus moves to its h1', async () => {
    const user = userEvent.setup();
    const onNewChat = vi.fn();
    render(<ThreadNotice variant="not-found" onNewChat={onNewChat} />);

    const heading = screen.getByRole('heading', {
      level: 1,
      name: 'Chat not found',
    });
    expect(heading).toHaveFocus();
    expect(heading).toHaveAttribute('tabindex', '-1');
    expect(
      screen.getByText('It may have been deleted, or the link is wrong.'),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull();

    await user.click(screen.getByRole('button', { name: 'New chat' }));
    expect(onNewChat).toHaveBeenCalledOnce();
  });

  it("load-error: «Couldn't load the chat» with «Retry» and «New chat»; focus moves to its h1", async () => {
    const user = userEvent.setup();
    const onRetry = vi.fn();
    const onNewChat = vi.fn();
    render(
      <ThreadNotice
        variant="load-error"
        onRetry={onRetry}
        onNewChat={onNewChat}
      />,
    );

    const heading = screen.getByRole('heading', {
      level: 1,
      name: "Couldn't load the chat",
    });
    expect(heading).toHaveFocus();
    expect(
      screen.getByText('Check your connection and try again.'),
    ).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Retry' }));
    expect(onRetry).toHaveBeenCalledOnce();
    expect(onNewChat).not.toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: 'New chat' }));
    expect(onNewChat).toHaveBeenCalledOnce();
  });

  it('deleted (E-8): inline «Chat deleted» as h2, its reason in an alert describing «New chat»; no h1, no «Retry»', async () => {
    const user = userEvent.setup();
    const onNewChat = vi.fn();
    render(<ThreadNotice variant="deleted" onNewChat={onNewChat} />);

    expect(
      screen.getByRole('heading', { level: 2, name: 'Chat deleted' }),
    ).toBeInTheDocument();
    expect(screen.queryByRole('heading', { level: 1 })).toBeNull();
    const alert = screen.getByRole('alert');
    expect(alert).toHaveTextContent('It was deleted in another tab or window.');
    const newChat = screen.getByRole('button', { name: 'New chat' });
    expect(newChat).toHaveAccessibleDescription(
      'It was deleted in another tab or window.',
    );
    expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Regenerate' })).toBeNull();

    await user.click(newChat);
    expect(onNewChat).toHaveBeenCalledOnce();
  });

  it('deleted (E-8): focus moves to «New chat» when it fell out of the hidden composer, and stays put otherwise', () => {
    // The composer held focus and was removed: focus fell back to <body>.
    const first = render(<input aria-label="Message" />);
    screen.getByRole('textbox', { name: 'Message' }).focus();
    first.rerender(<ThreadNotice variant="deleted" onNewChat={vi.fn()} />);
    expect(screen.getByRole('button', { name: 'New chat' })).toHaveFocus();
    first.unmount();

    // Focus is elsewhere (e.g. in the sidebar): the notice does not take it.
    const second = render(<button type="button">Conversation B</button>);
    screen.getByRole('button', { name: 'Conversation B' }).focus();
    second.rerender(
      <>
        <button type="button">Conversation B</button>
        <ThreadNotice variant="deleted" onNewChat={vi.fn()} />
      </>,
    );
    expect(
      screen.getByRole('button', { name: 'Conversation B' }),
    ).toHaveFocus();
    expect(screen.getByRole('button', { name: 'New chat' })).not.toHaveFocus();
  });
});
