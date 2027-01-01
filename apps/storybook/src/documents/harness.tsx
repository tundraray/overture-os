import { useEffect, useRef } from 'react';
import { waitFor } from 'storybook/test';
import { useStore } from 'zustand';

import type { BlockEditor } from '@ui/documents/block-editor';
import { DocumentTabBody } from '@ui/documents/conversation-documents';
import { useShellServices } from '@ui/lib/shell';
import { ShellServicesProvider } from '@ui/testing/shell-services';
import { ownerDocument, PROPOSAL_TEXT, TEXT } from '../testing/documents';
import { PanelTab } from '../testing/panel-tab';
import { find, SLOW } from '../testing/play';

/** The same text with a chart, a diagram, a formula, code and markup the editor keeps as it is. */
export const RICH_TEXT = `${TEXT}

\`\`\`report
{"title":"Errors by hour","blocks":[{"kind":"chart","title":"Errors by hour","variant":"bar","series":["Errors"],"points":[{"label":"13:00","values":[4]},{"label":"14:00","values":[92]},{"label":"15:00","values":[37]}]}]}
\`\`\`

\`\`\`mermaid
flowchart LR
  Checkout --> Gateway --> Bank
\`\`\`

$$
wait = queue / rate
$$

\`\`\`sql
select count(*) from payments where status = 'failed';
\`\`\`

<div>raw markup of the source</div>`;

export const proposed = (afterSave = false) =>
  ownerDocument({
    proposal: {
      writer: 'Chat',
      at: '2026-12-20T14:32:00.000Z',
      afterSave,
    },
    proposalText: PROPOSAL_TEXT,
  });

/** Does `act` once, after the editor of the tab's edit stands on the page. */
function EditorAct({ act }: { act: (editor: BlockEditor) => unknown }) {
  const { editDrafts } = useShellServices();
  const editor = useStore(editDrafts, (state) => state.drafts['story']?.editor);
  const done = useRef(false);

  useEffect(() => {
    if (editor === undefined || done.current) return;

    done.current = true;

    void waitFor(() => {
      if (!editor.view.dom.isConnected) throw new Error('No editor yet');
    }, SLOW).then(() => act(editor));
  }, [editor, act]);

  return null;
}

/** One document as its tab of the side panel shows it; `act` then works in the editor as a person would. */
export function DocumentStory({
  wide,
  act,
}: {
  wide?: boolean;
  act?: (editor: BlockEditor) => unknown;
}) {
  return (
    <ShellServicesProvider>
      <PanelTab wide={wide}>
        <DocumentTabBody
          documentId={ownerDocument().id}
          draftKey="story"
          onShown={() => undefined}
          onClose={() => undefined}
        />
      </PanelTab>
      {act !== undefined && <EditorAct act={act} />}
    </ShellServicesProvider>
  );
}

/** Selects the first `phrase` of the text, as a drag over it does; done once the editor has taken the selection. */
export async function selectPhrase(
  editor: BlockEditor,
  phrase: string,
): Promise<void> {
  const walker = document.createTreeWalker(
    editor.view.dom,
    NodeFilter.SHOW_TEXT,
  );

  editor.view.focus();

  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const at = node.textContent?.indexOf(phrase) ?? -1;
    if (at >= 0) {
      document
        .getSelection()
        ?.setBaseAndExtent(node, at, node, at + phrase.length);

      break;
    }
  }

  await waitFor(() => {
    const { doc, selection } = editor.view.state;
    if (doc.textBetween(selection.from, selection.to) !== phrase) {
      throw new Error(`Not selected: ${phrase}`);
    }
  }, SLOW);
}

/** Types at the end of the text. */
export function typeAtEnd(editor: BlockEditor, text: string): void {
  const { state } = editor.view;
  editor.view.focus();
  editor.view.dispatch(state.tr.insertText(text, state.doc.content.size - 1));
}

export function pressKey(
  target: Element,
  key: string,
  modifiers: KeyboardEventInit = {},
): void {
  target.dispatchEvent(
    new KeyboardEvent('keydown', { key, bubbles: true, ...modifiers }),
  );
}

/** Presses the first element at `selector` under `root`, once it is there. */
export const pressIn = async (
  root: ParentNode,
  selector: string,
): Promise<void> => (await find(selector, root)).click();
