import { render, screen, waitFor, within } from '@/test/render';
import userEvent from '@testing-library/user-event';
import { useRef, useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { ShellServicesProvider } from '@/test/shell-services';
import { DeleteThreadDialog } from '@/components/delete-thread-dialog';

type HarnessProps = {
  onConfirm?: () => void;
};

/** The dialog opened from a «⋯» button that is its final-focus target, as the thread list renders it. */
function Harness({ onConfirm = vi.fn() }: HarnessProps) {
  const [open, setOpen] = useState(false);
  const actionsRef = useRef<HTMLButtonElement>(null);
  return (
    <>
      <button ref={actionsRef} type="button" onClick={() => setOpen(true)}>
        Actions for chat “Q3 report”
      </button>
      <DeleteThreadDialog
        open={open}
        threadId="thread-q3"
        threadTitle="Q3 report"
        onConfirm={onConfirm}
        onOpenChange={setOpen}
        finalFocus={actionsRef}
      />
    </>
  );
}

async function openDialog(props: HarnessProps = {}) {
  const user = userEvent.setup();
  render(
    <ShellServicesProvider>
      <Harness {...props} />
    </ShellServicesProvider>,
  );
  await user.click(
    screen.getByRole('button', { name: 'Actions for chat “Q3 report”' }),
  );
  const dialog = await screen.findByRole('alertdialog', {
    name: 'Delete chat?',
  });
  return { user, dialog };
}

describe('DeleteThreadDialog — DLG-01 (AC-06.1)', () => {
  it('is an alertdialog «Delete chat?» naming the thread in quotation marks, with focus on «Cancel»', async () => {
    const { dialog } = await openDialog();

    expect(dialog).toHaveAccessibleDescription(
      "Chat “Q3 report” and all its messages will be deleted. This can't be undone.",
    );
    expect(
      within(dialog)
        .getAllByRole('button')
        .map((button) => button.textContent),
    ).toEqual(['Cancel', 'Delete']);
    await waitFor(() =>
      expect(
        within(dialog).getByRole('button', { name: 'Cancel' }),
      ).toHaveFocus(),
    );
  });

  it('«Delete» confirms once and closes the dialog at once', async () => {
    const onConfirm = vi.fn<() => void>();
    const { user, dialog } = await openDialog({ onConfirm });

    await user.click(within(dialog).getByRole('button', { name: 'Delete' }));

    expect(onConfirm).toHaveBeenCalledOnce();
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
  });

  it('«Cancel» closes without confirming and returns focus to «⋯»', async () => {
    const onConfirm = vi.fn<() => void>();
    const { user, dialog } = await openDialog({ onConfirm });

    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));

    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    expect(onConfirm).not.toHaveBeenCalled();
    await waitFor(() =>
      expect(
        screen.getByRole('button', { name: 'Actions for chat “Q3 report”' }),
      ).toHaveFocus(),
    );
  });
});
