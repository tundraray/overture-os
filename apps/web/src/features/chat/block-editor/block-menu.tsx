'use client';

import { useId, useRef, type RefObject } from 'react';
import {
  ArrowDown,
  ArrowUp,
  BetweenHorizontalStart,
  MessageSquarePlus,
  Trash2,
} from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useStore } from 'zustand';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
} from '@/components/ui/dropdown-menu';
import type { BlockEditor } from '@/features/chat/block-editor/block-editor';
import { useCommentAction } from '@/features/chat/block-editor/comment-action';
import {
  BLOCK_KIND_NAMES,
  isVerbatimKind,
  TABLE_EDITS,
  TEXT_KINDS,
  type BlockKind,
  type TextKind,
} from '@/features/chat/block-editor/block-kinds';
import type {
  BlockMenuState,
  Blocks,
} from '@/features/chat/block-editor/blocks';

/** The menu of the block with the field, at its handle; closed, it gives focus back to the text. */
export function BlockMenu({
  editor,
  handle,
}: {
  editor: BlockEditor;
  handle: RefObject<HTMLElement | null>;
}) {
  const t = useTranslations('agents.documents.editor.blocks');
  const { blocks, menus, view } = editor;
  const { menu, menuOpen } = useStore(blocks.state);
  const noteId = useId();
  const insertBelow = useRef(false);
  return (
    <DropdownMenu
      open={menuOpen}
      onOpenChange={(open) => {
        if (open || menu === null) return;
        blocks.closeMenu();
        if (insertBelow.current) menus.openInsert(menu.pos);
        insertBelow.current = false;
      }}
    >
      {menu !== null && (
        <DropdownMenuContent
          aria-label={t('menu')}
          aria-describedby={isVerbatimKind(menu.kind) ? noteId : undefined}
          anchor={handle}
          className="w-56"
          finalFocus={() => view.dom}
        >
          <OwnItems blocks={blocks} menu={menu} noteId={noteId} />
          <DropdownMenuItem
            disabled={!menu.canMoveUp}
            onClick={() => blocks.move(-1)}
          >
            <ArrowUp aria-hidden />
            {t('moveUp')}
          </DropdownMenuItem>
          <DropdownMenuItem
            disabled={!menu.canMoveDown}
            onClick={() => blocks.move(1)}
          >
            <ArrowDown aria-hidden />
            {t('moveDown')}
          </DropdownMenuItem>
          <DropdownMenuItem
            // The insert menu goes when the text loses focus, and a pressed item takes focus until its menu closes.
            onClick={() => {
              insertBelow.current = true;
            }}
          >
            <BetweenHorizontalStart aria-hidden />
            {t('insertBelow')}
          </DropdownMenuItem>
          {!isVerbatimKind(menu.kind) && menu.kind !== 'divider' && (
            <CommentItem editor={editor} pos={menu.pos} />
          )}
          <DropdownMenuSeparator />
          <DropdownMenuItem variant="destructive" onClick={blocks.remove}>
            <Trash2 aria-hidden />
            {t('delete')}
          </DropdownMenuItem>
        </DropdownMenuContent>
      )}
    </DropdownMenu>
  );
}

/** «Comment» on the whole text of the block; what stands in its way is said in the item. */
function CommentItem({
  editor: { view },
  pos,
}: {
  editor: BlockEditor;
  pos: number;
}) {
  const t = useTranslations('agents.documents.comments');
  const action = useCommentAction();
  const node = view.state.doc.nodeAt(pos);
  if (action === null || node === null) return null;
  return (
    <DropdownMenuItem
      disabled={action.blocked !== null || node.textContent.trim() === ''}
      onClick={() => action.start({ from: pos, to: pos + node.nodeSize })}
    >
      <MessageSquarePlus aria-hidden />
      <span className="flex min-w-0 flex-col">
        {t('add')}
        {action.blocked !== null && (
          <span className="text-caption whitespace-normal">
            {action.blocked}
          </span>
        )}
      </span>
    </DropdownMenuItem>
  );
}

/** The items only some blocks have, above the common ones: the kind of a text block, a table's rows and columns. */
function OwnItems({
  blocks,
  menu: { kind, tableEdits },
  noteId,
}: {
  blocks: Blocks;
  menu: BlockMenuState;
  /** The line that the agent changes the contents describes the menu, since focus skips it. */
  noteId: string;
}) {
  const t = useTranslations('agents.documents.editor.blocks');
  if (kind === 'divider') return null;
  return (
    <>
      {isVerbatimKind(kind) ? (
        <p
          id={noteId}
          className="text-muted-foreground px-2 py-1.5 text-caption"
        >
          {t('agentChanges')}
        </p>
      ) : kind === 'table' ? (
        TABLE_EDITS.map((edit) => (
          <DropdownMenuItem
            key={edit}
            disabled={!tableEdits.includes(edit)}
            onClick={() => blocks.editTable(edit)}
          >
            {t(edit)}
          </DropdownMenuItem>
        ))
      ) : (
        <KindMenu kind={kind} onPick={blocks.turnInto} />
      )}
      <DropdownMenuSeparator />
    </>
  );
}

function KindMenu({
  kind,
  onPick,
}: {
  kind: BlockKind;
  onPick: (kind: TextKind) => void;
}) {
  const t = useTranslations();
  return (
    <DropdownMenuSub>
      <DropdownMenuSubTrigger>
        {t('agents.documents.editor.blocks.type')}
      </DropdownMenuSubTrigger>
      <DropdownMenuSubContent className="min-w-48">
        <DropdownMenuRadioGroup value={kind}>
          {TEXT_KINDS.map((one) => (
            <DropdownMenuRadioItem
              key={one}
              value={one}
              closeOnClick
              onClick={() => onPick(one)}
            >
              {t(BLOCK_KIND_NAMES[one])}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuSubContent>
    </DropdownMenuSub>
  );
}
