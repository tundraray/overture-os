import { act, render, screen, waitFor } from '@/test/render';
import userEvent from '@testing-library/user-event';
import { toast } from 'sonner';
import { afterEach, expect, it, vi } from 'vitest';
import { Toaster } from '@/components/ui/sonner';
import { createShellServices } from '@/features/shell/create-shell-services';
import { ShellServicesContext } from '@/lib/shell/shell-services';
import { openEditor, typeAfter } from '@/test/document-edits';
import { CancelledEdits } from './cancelled-edits';

let pathname = '/chat/a';
vi.mock('next/navigation', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/navigation')>()),
  usePathname: () => pathname,
}));

const PLAN = 'document:a:1';

afterEach(() => {
  toast.dismiss();
  pathname = '/chat/a';
});

// Catches: a notice that outlives its edit or an edit that outlives its notice after the user leaves the conversation,
//   and the first notice, gone a moment later, taking away the edit cancelled after it.
it('a cancelled edit comes back from its own notice, and leaving the conversation drops both', async () => {
  const user = userEvent.setup();
  const services = createShellServices();
  const { editDrafts } = services;
  const tree = () => (
    <ShellServicesContext.Provider value={services}>
      <CancelledEdits />
      <Toaster />
    </ShellServicesContext.Provider>
  );
  const editAndCancel = async (typed: string): Promise<void> => {
    const editor = await openEditor('Saved text\n');
    act(() => {
      editDrafts.start(PLAN, { editor, baseVersion: 1, title: 'Plan' });
      typeAfter(editor.view, 'Saved text', typed);
    });
    act(() => editDrafts.cancel(PLAN));
  };
  const notices = () => screen.queryAllByText('Changes discarded');
  const { rerender } = render(tree());

  await editAndCancel(', first');
  await waitFor(() => expect(notices()).toHaveLength(1));
  await editAndCancel(', second');
  // The first notice has gone, and the second one stands.
  await waitFor(() => expect(notices()).toHaveLength(2));
  await waitFor(() => expect(notices()).toHaveLength(1));

  await user.click(screen.getByRole('button', { name: 'Bring them back' }));
  expect(editDrafts.getState().drafts[PLAN].editor.markdown()).toBe(
    'Saved text, second\n',
  );
  await waitFor(() => expect(notices()).toHaveLength(0));

  act(() => editDrafts.cancel(PLAN));
  await waitFor(() => expect(notices()).toHaveLength(1));
  pathname = '/chat/b';
  rerender(tree());
  expect(editDrafts.getState().cancelled).toEqual({});
  await waitFor(() => expect(notices()).toHaveLength(0));
});
