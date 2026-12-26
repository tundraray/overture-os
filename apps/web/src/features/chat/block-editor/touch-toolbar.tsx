'use client';

import { useRef } from 'react';
import { Toolbar } from '@base-ui/react/toolbar';
import { GripVertical, Plus, Redo2, Undo2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useStore } from 'zustand';
import type { BlockEditor } from '@/features/chat/block-editor/block-editor';
import {
  CommentButton,
  FormatButtons,
  ToolbarButton,
  useTextFocused,
} from '@/features/chat/block-editor/format-toolbar';

const BUTTON = 'size-9 touch:size-9';

/**
 * Under a finger, the row of tools at the bottom while the caret is in the text: it stands in for the field beside a
 * block and the toolbar over a selection, and scrolls sideways.
 */
export function TouchToolbar({ editor }: { editor: BlockEditor }) {
  const t = useTranslations('agents.documents.editor');
  const toolbarRef = useRef<HTMLDivElement>(null);
  const focused = useTextFocused(editor, toolbarRef);
  const canUndo = useStore(editor.state, (state) => state.canUndo);
  const canRedo = useStore(editor.state, (state) => state.canRedo);
  const { view, menus, blocks } = editor;

  if (!focused) return null;
  /** A button reached by a keyboard has taken focus: its action needs the caret back in the text. */
  const inText = (act: () => void) => (): void => {
    view.focus();
    act();
  };
  const insert = (): void => {
    const { block } = blocks.state.getState();
    if (block !== null) menus.openInsert(block.pos);
  };
  return (
    <Toolbar.Root
      ref={toolbarRef}
      aria-label={t('format.label')}
      // Otherwise the panel's shelf would slide away with the row.
      data-base-ui-swipe-ignore
      className="bg-background no-scrollbar relative hidden h-11 items-center gap-1 overflow-x-auto border-t px-2 pointer-coarse:flex"
      // The press leaves focus, the caret and the on-screen keyboard to the text.
      onMouseDown={(event) => event.preventDefault()}
    >
      {view.editable && (
        <>
          <ToolbarButton
            label={t('blocks.insert')}
            className={BUTTON}
            onPress={inText(insert)}
          >
            <Plus aria-hidden />
          </ToolbarButton>
          <ToolbarButton
            label={t('blocks.menu')}
            className={BUTTON}
            onPress={inText(blocks.openMenu)}
          >
            <GripVertical aria-hidden />
          </ToolbarButton>
          <ToolbarButton
            label={t('undo')}
            disabled={!canUndo}
            className={BUTTON}
            onPress={inText(editor.undo)}
          >
            <Undo2 aria-hidden />
          </ToolbarButton>
          <ToolbarButton
            label={t('redo')}
            disabled={!canRedo}
            className={BUTTON}
            onPress={inText(editor.redo)}
          >
            <Redo2 aria-hidden />
          </ToolbarButton>
          <FormatButtons editor={editor} className={BUTTON} />
        </>
      )}
      <CommentButton editor={editor} className={BUTTON} />
    </Toolbar.Root>
  );
}
