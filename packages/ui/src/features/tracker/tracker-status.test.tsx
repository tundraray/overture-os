import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import { render, screen, waitFor } from '../../test-support';

import { TrackerStatusSelect } from './tracker-status';

describe('TrackerValueMenu', () => {
  // Browser check: the menu stayed open after a pick, and a stray click on it changed the value again.
  it('closes on a pick and returns focus to the trigger', async () => {
    const user = userEvent.setup();
    const onSelect = vi.fn();
    render(
      <TrackerStatusSelect status="todo" saving={false} onSelect={onSelect} />,
    );
    const trigger = screen.getByRole('button', { name: 'Status: To do' });

    await user.click(trigger);
    await user.click(
      await screen.findByRole('menuitemradio', { name: 'In progress' }),
    );

    expect(onSelect).toHaveBeenCalledWith('in_progress');
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());
    expect(trigger).toHaveFocus();
  });
});
