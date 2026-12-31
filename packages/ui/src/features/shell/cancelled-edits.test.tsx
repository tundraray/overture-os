import userEvent from '@testing-library/user-event';
import { toast } from 'sonner';
import { afterEach, expect, it } from 'vitest';

import { Toaster } from '../../elements/toaster';
import { ShellServicesContext } from '../../lib/shell/shell-services';
import {
  act,
  createTestShellServices,
  render,
  screen,
  waitFor,
} from '../../test-support';
import { TestAppPlatform } from '../../testing/app-platform';
import { openEditor, typeAfter } from '../../testing/document-edits';

import { CancelledEdits } from './cancelled-edits';

let pathname = '/chat/a';
const usePath = () => pathname;

const PLAN = 'document:1';

afterEach(() => {
  toast.dismiss();
  pathname = '/chat/a';
});

// Catches: a notice that outlives its edit or an edit that outlives its notice after the user leaves the conversation,
//   and the first notice, gone a moment later, taking away the edit cancelled after it.
it('a cancelled edit comes back from its own notice, and leaving the conversation drops both', async () => {
  const user = userEvent.setup();
  const services = createTestShellServices();
  const { editDrafts } = services;

  const tree = () => (
    <TestAppPlatform overrides={{ usePath }}>
      <ShellServicesContext.Provider value={services}>
        <CancelledEdits />
        <Toaster />
      </ShellServicesContext.Provider>
    </TestAppPlatform>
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
  const firstNotice = await screen.findByText('Changes discarded');
  await editAndCancel(', second');
  await waitFor(() => expect(firstNotice).not.toBeInTheDocument());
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
