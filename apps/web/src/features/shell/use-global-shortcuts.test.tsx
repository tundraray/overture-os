import { fireEvent, renderHook } from '@/test/render';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useGlobalShortcuts } from './use-global-shortcuts';

const { newChat, findInConversation } = vi.hoisted(() => ({
  newChat: vi.fn(),
  findInConversation: vi.fn<() => boolean>(),
}));

vi.mock('@/lib/shell/shell-actions', () => ({
  useShellActions: () => ({ newChat, findInConversation }),
}));

afterEach(() => {
  document.body.replaceChildren();
});

describe('useGlobalShortcuts — Ctrl/⌘+Shift+O wiring (AC-22.1)', () => {
  it('opens a new chat and takes the key from the browser; inside SB-08 it does neither', () => {
    renderHook(() => useGlobalShortcuts());
    const composer = document.body.appendChild(
      document.createElement('textarea'),
    );
    const renameWrapper = document.body.appendChild(
      document.createElement('div'),
    );
    renameWrapper.setAttribute('data-shortcuts-blocked', '');
    const renameField = renameWrapper.appendChild(
      document.createElement('input'),
    );
    const keys = { code: 'KeyO', key: 'O', ctrlKey: true, shiftKey: true };

    const composerNotPrevented = fireEvent.keyDown(composer, keys);

    expect(newChat).toHaveBeenCalledExactlyOnceWith();
    expect(composerNotPrevented).toBe(false);

    const renameNotPrevented = fireEvent.keyDown(renameField, keys);

    expect(newChat).toHaveBeenCalledTimes(1);
    expect(renameNotPrevented).toBe(true);
  });
});

// chat-elements EL-10, DD §Risks (Ctrl/⌘+F): red when the browser's own find is taken off a conversation's screen, or
// left to the browser on one.
describe('useGlobalShortcuts — Ctrl/⌘+F', () => {
  it.each([
    { where: 'a conversation', opens: true, prevented: true },
    { where: 'another screen', opens: false, prevented: false },
  ])(
    'on $where the browser loses the key: $prevented',
    ({ opens, prevented }) => {
      findInConversation.mockReturnValue(opens);
      renderHook(() => useGlobalShortcuts());
      const composer = document.body.appendChild(
        document.createElement('textarea'),
      );

      const notPrevented = fireEvent.keyDown(composer, {
        code: 'KeyF',
        key: 'f',
        ctrlKey: true,
      });

      expect(notPrevented).toBe(!prevented);
    },
  );
});
