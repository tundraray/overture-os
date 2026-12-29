import { expect, it } from 'vitest';
import { openEditor } from '../../../testing';
import { DocumentMarkupContext } from '../../../documents/document-platform';
import { useSidebar, SidebarProvider } from '../../../sidebar';
import { BlockEditorView } from '../../../documents/block-editor/block-editor-view';
import { DocumentMarkdown } from '../content/document-markdown';
import { CodeBlockHeader } from '../content/markdown-text';
import { useSidebarShortcut } from '../../../shell-shortcuts';
import { fireEvent, render, screen } from '../../../test-support';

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
        <DocumentMarkupContext
          value={{
            Markdown: DocumentMarkdown,
            CodeHeader: CodeBlockHeader,
          }}
        >
          <BlockEditorView editor={editor} />
        </DocumentMarkupContext>
      </SidebarProvider>,
    );
    const press = { code: 'KeyB', key: 'b', keyCode: 66, ...modifier };

    fireEvent.keyDown(editor.view.dom, press);
    expect(screen.getByRole('status')).toHaveTextContent('expanded');

    fireEvent.keyDown(document.body, press);
    expect(screen.getByRole('status')).toHaveTextContent('collapsed');
    editor.destroy();
  },
);
