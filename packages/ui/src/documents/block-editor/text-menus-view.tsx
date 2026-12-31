'use client';

import { useStore } from 'zustand';

import type { BlockEditor } from './block-editor';
import { FormatToolbar } from './format-toolbar';
import { InsertMenu } from './insert-menu';
import { LinkCard } from './link-card';

/** The menus over the text of an editor, one at a time. */
export function TextMenusView({ editor }: { editor: BlockEditor }) {
  const { menu, selected } = useStore(editor.menus.state);
  return (
    <>
      <FormatToolbar
        editor={editor}
        selected={menu === null ? selected : null}
      />
      {menu?.kind === 'insert' && <InsertMenu editor={editor} menu={menu} />}
      {menu?.kind === 'link' && (
        <LinkCard key={menu.from} editor={editor} card={menu} />
      )}
    </>
  );
}
