import { expect, it } from 'vitest';

import { BlockEditorView } from '../../../documents/block-editor-view';
import { SidebarProvider, useSidebar } from '../../../elements/sidebar';
import { useSidebarShortcut } from '../../../lib/shell-shortcuts';
import {
  fireEvent,
  render,
  screen,
  ShellServicesProvider,
} from '../../../test-support';
import { openEditor } from '../../../testing/document-edits';

function SidebarState() {
  const { state, toggleSidebar } = useSidebar();
  useSidebarShortcut(toggleSidebar);
  return <output>{state}</output>;
}

// Catches: Ctrl+B or ⌘+B in a code block, where there is no bold, collapses the sidebar.
it.each([
  ['Ctrl', { ctrlKey: true }],
  ['⌘', { metaKey: true }],
])(
  '%s+B in the text leaves the sidebar alone and elsewhere toggles it',
  async (_key, modifier) => {
    const editor = await openEditor('```js\ncode\n```\n');

    render(
      <SidebarProvider defaultOpen defaultWidth={260}>
        <SidebarState />
        <BlockEditorView editor={editor} />
      </SidebarProvider>,
      { wrapper: ShellServicesProvider },
    );

    const press = { code: 'KeyB', key: 'b', keyCode: 66, ...modifier };

    fireEvent.keyDown(editor.view.dom, press);
    expect(screen.getByRole('status')).toHaveTextContent('expanded');

    fireEvent.keyDown(document.body, press);
    expect(screen.getByRole('status')).toHaveTextContent('collapsed');
    editor.destroy();
  },
);
