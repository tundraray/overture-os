import { afterEach, expect, it, vi } from 'vitest';
import userEvent from '@testing-library/user-event';
import {
  createPanelStore,
  createHistoryPlacesStore,
} from '@overture-os/client';
import {
  SidebarProvider,
  TooltipProvider,
  formats,
  uiMessages,
} from '@overture-os/ui';
import {
  render,
  screen,
  waitFor,
  fireEvent,
  within,
} from '@testing-library/react';
import { IntlProvider } from 'use-intl';
import { DesktopPalette } from './palette';

vi.mock('./conversation-documents', () => ({
  useThreadDocuments: () => ({ data: undefined }),
}));
afterEach(() => vi.unstubAllGlobals());

it('opens a new Desktop chat from the palette and its shortcut, and preserves modal and editor keystrokes', async () => {
  vi.stubGlobal('desktop', {
    searchConversations: vi.fn(async () => ({ matches: [], nextCursor: null })),
  });
  const panel = createPanelStore({
    logger: { warn: vi.fn() },
    storage: () => window.localStorage,
  });
  const places = createHistoryPlacesStore({
    api: {
      placeThread: vi.fn(),
      createSection: vi.fn(),
      renameSection: vi.fn(),
      deleteSection: vi.fn(),
      orderSections: vi.fn(),
    },
    notify: vi.fn(),
  });
  const newChat = vi.fn();
  const find = vi.fn();
  const focusComposer = vi.fn();
  render(
    <IntlProvider locale="en" messages={uiMessages.en} formats={formats}>
      <SidebarProvider>
        <TooltipProvider>
          <textarea data-shortcuts-blocked aria-label="Editing" />
          <DesktopPalette
            thread={null}
            history={[]}
            actions={{
              rename: vi.fn(),
              importFile: vi.fn(),
              exportFile: vi.fn(),
              copyLink: vi.fn(),
            }}
            places={places}
            panel={panel}
            overview={null}
            chat
            find={find}
            openArchive={vi.fn()}
            openById={vi.fn()}
            openMatch={vi.fn()}
            setArchived={vi.fn()}
            togglePanel={vi.fn()}
            newChat={newChat}
            focusComposer={focusComposer}
          />
        </TooltipProvider>
      </SidebarProvider>
    </IntlProvider>,
  );
  const user = userEvent.setup();
  fireEvent.keyDown(screen.getByLabelText('Editing'), {
    ctrlKey: true,
    code: 'KeyK',
  });
  expect(screen.queryByRole('dialog')).toBeNull();
  fireEvent.keyDown(window, { ctrlKey: true, code: 'KeyK' });
  const dialog = await screen.findByRole('dialog', { name: 'Command palette' });
  expect(
    within(dialog).queryByRole('option', {
      name: /settings|library|tour|rename conversation/i,
    }),
  ).toBeNull();
  fireEvent.keyDown(within(dialog).getByRole('combobox'), {
    altKey: true,
    code: 'Enter',
  });
  expect(focusComposer).not.toHaveBeenCalled();
  await user.click(within(dialog).getByRole('option', { name: /new chat/i }));
  await waitFor(() => expect(newChat).toHaveBeenCalledTimes(1));
  fireEvent.keyDown(window, { ctrlKey: true, shiftKey: true, code: 'KeyO' });
  expect(newChat).toHaveBeenCalledTimes(2);
  fireEvent.keyDown(window, { ctrlKey: true, code: 'KeyF' });
  expect(find).not.toHaveBeenCalled();
});
