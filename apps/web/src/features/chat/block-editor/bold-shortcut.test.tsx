import { DocumentMarkupContext } from '@overture-os/ui';
import { DocumentMarkdown } from '@/features/chat/content/document-markdown';
import { CodeBlockHeader } from '@/features/chat/content/markdown-text';
import { useSidebar } from '@overture-os/ui';
import { fireEvent, render, screen } from '@/test/render';
import { expect, it } from 'vitest';
import { SidebarProvider } from '@/components/ui/sidebar';
import { openEditor } from '@/test/document-edits';
import { BlockEditorView } from './block-editor-view';

function SidebarState() {
  return <output>{useSidebar().state}</output>;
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
          value={{ Markdown: DocumentMarkdown, CodeHeader: CodeBlockHeader }}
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
