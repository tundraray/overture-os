import { describe, expect, it, vi } from 'vitest';

import { render, screen } from './test-support';
import { ThreadNotice } from './thread-notice';

describe('ThreadNotice — TH-06 / TH-07 (AC-04.3, AC-02.5)', () => {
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
