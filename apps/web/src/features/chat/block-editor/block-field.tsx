'use client';

import {
  useLayoutEffect,
  useRef,
  useState,
  type PropsWithChildren,
  type RefObject,
} from 'react';
import { GripVertical, Plus } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useStore } from 'zustand';
import type { EditorView } from '@milkdown/kit/prose/view';
import { TooltipIconButton } from '@/components/tooltip-icon-button';
import { Button } from '@/components/ui/button';
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip';
import type { BlockEditor } from '@/features/chat/block-editor/block-editor';
import { BlockFieldRoom } from '@/features/chat/block-editor/block-field-room';
import { BlockMenu } from '@/features/chat/block-editor/block-menu';
import {
  blockRect,
  blockUnder,
  firstLineCentre,
  gapAt,
} from '@/features/chat/block-editor/block-place';
import { scrollerOf } from '@/features/chat/block-editor/text-place';
import { useEdgeScroll } from '@/hooks/use-edge-scroll';
import { usePointerDrag } from '@/hooks/use-pointer-drag';

/** Marks a block's handle: the source of a drag. */
const HANDLE_ATTRIBUTE = 'data-block-handle';
/** Marks the text with its field: the drop target. */
const TEXT_ATTRIBUTE = 'data-block-text';

/** A press on the handle becomes a drag after this move. */
const DRAG_THRESHOLD_PX = 4;

const FIELD_BUTTON = 'text-subtle-foreground';
/**
 * A finger has no field, but its unseen place holds the block's menu. The buttons are not a stop of Tab, since the menu
 * of a chosen block does the same.
 */
const FIELD_LAYER = 'invisible absolute z-10 flex pointer-fine:visible';

/** A block's place in the text's box, in px: the middle of its first line and, for a table, the edges of its cells. */
type Place = {
  centre: number;
  table: { bottom: number; left: number; right: number } | null;
};

/** The table of the block at `pos`; null for any other block. */
function tableAt(view: EditorView, pos: number): HTMLElement | null {
  const dom = view.nodeDOM(pos);
  return dom instanceof Element ? dom.querySelector('table') : null;
}

function placeIn(
  { view, blocks }: BlockEditor,
  box: HTMLElement | null,
): Place | null {
  const { block } = blocks.state.getState();
  const node = block === null ? null : view.state.doc.nodeAt(block.pos);
  if (box === null || block === null || node === null) return null;
  const rect = blockRect(view, block.pos);
  const centre = firstLineCentre(view, { pos: block.pos, node });
  if (rect === null || centre === null) return null;
  const origin = box.getBoundingClientRect();
  const table = tableAt(view, block.pos);
  return {
    centre: centre - origin.top,
    table:
      block.kind !== 'table' || table === null
        ? null
        : {
            bottom: rect.bottom - origin.top,
            left: rect.left - origin.left,
            // A table wider than the text scrolls inside it.
            right:
              Math.min(table.getBoundingClientRect().right, rect.right) -
              origin.left,
          },
  };
}

/** The place of the block that has the field; it follows the block when a text or a chart above it, or its table, grows. */
function useFieldPlace(
  editor: BlockEditor,
  box: RefObject<HTMLElement | null>,
): Place | null {
  const block = useStore(editor.blocks.state, (state) => state.block);
  const [place, setPlace] = useState<Place | null>(null);
  useLayoutEffect(() => {
    const measure = (): void => setPlace(placeIn(editor, box.current));
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(editor.view.dom);
    // A table grows with the words of its cells while the text keeps its size.
    const table = block === null ? null : tableAt(editor.view, block.pos);
    if (table !== null) observer.observe(table);
    return () => observer.disconnect();
  }, [editor, box, block]);
  return block === null ? null : place;
}

/** A drag and the line of the gap a release puts the block into; without a line it changes nothing. */
type BlockDrag = { line: number | null };

/** Drags the block with the field by its handle; the text scrolls while the pointer stands at its edge. */
function useBlockDrag(
  { view, blocks }: BlockEditor,
  box: RefObject<HTMLElement | null>,
) {
  const [shown, setShown] = useState<BlockDrag | null>(null);
  /** The height of the pointer; null while nothing is dragged. */
  const pointerY = useRef<number | null>(null);
  const edgeScroll = useEdgeScroll('y', () => scrollerOf(view.dom));
  const onPointerDown = usePointerDrag({
    sourceSelector: `[${HANDLE_ATTRIBUTE}]`,
    targetSelector: `[${TEXT_ATTRIBUTE}]`,
    threshold: DRAG_THRESHOLD_PX,
    onMove: ({ target, y }) => {
      if (pointerY.current === null) {
        const { block } = blocks.state.getState();
        if (block === null) return;
        blocks.drag(block.pos);
      }
      pointerY.current = y;
      edgeScroll.follow(y);
      const pos = blocks.dragged();
      const gap = target === null || pos === null ? null : gapAt(view, pos, y);
      const top = box.current?.getBoundingClientRect().top ?? 0;
      setShown({ line: gap === null ? null : gap.y - top });
    },
    onEnd: ({ target }) => {
      const y = pointerY.current;
      pointerY.current = null;
      edgeScroll.stop();
      setShown(null);
      if (y === null) return;
      // The document can have changed since the last move: the block and the gap are where they are now.
      const pos = blocks.dragged();
      blocks.drag(null);
      if (target === null) blocks.point(null);
      else if (pos !== null) {
        const gap = gapAt(view, pos, y);
        if (gap !== null) blocks.drop(pos, gap.index);
      }
    },
  });
  return { drag: shown, onPointerDown };
}

/**
 * The text with the field at the side of one block, under the pointer or with the caret: «+» and the handle that opens
 * the block's menu and drags the block. A table has a «+» at its last row and at its last column too.
 */
export function BlockField({
  editor,
  children,
}: PropsWithChildren<{ editor: BlockEditor }>) {
  const t = useTranslations('agents.documents.editor.blocks');
  const { view, menus, blocks } = editor;
  const boxRef = useRef<HTMLDivElement>(null);
  const handleRef = useRef<HTMLButtonElement>(null);
  const place = useFieldPlace(editor, boxRef);
  const menuOpen = useStore(blocks.state, (state) => state.menuOpen);
  const { drag, onPointerDown } = useBlockDrag(editor, boxRef);
  const insert = (): void => {
    const { block } = blocks.state.getState();
    if (block !== null) menus.openInsert(block.pos);
  };
  return (
    <>
      <div
        {...{ [TEXT_ATTRIBUTE]: '' }}
        // A finger moved sideways selects text or scrolls a table; the panel's shelf would slide away with it.
        data-base-ui-swipe-ignore
        onPointerDown={onPointerDown}
        onPointerMove={({ pointerType, buttons, clientX, clientY }) => {
          if (pointerType !== 'mouse' || buttons !== 0) return;
          const under = blockUnder(view, clientX, clientY);
          if (under !== null) blocks.point(under);
        }}
        // A pressed handle keeps its block until the release.
        onPointerLeave={({ buttons }) => {
          if (buttons === 0) blocks.point(null);
        }}
      >
        <BlockFieldRoom ref={boxRef}>
          {children}
          {place !== null && (
            // The press leaves focus and the caret in the text.
            <div onMouseDown={(event) => event.preventDefault()}>
              <div
                className={`${FIELD_LAYER} start-0 -translate-y-1/2`}
                style={{ top: place.centre }}
              >
                <TooltipIconButton
                  tooltip={t('insert')}
                  side="top"
                  tabIndex={-1}
                  className={`${FIELD_BUTTON} hidden @min-[560px]:inline-flex`}
                  onClick={insert}
                >
                  <Plus aria-hidden />
                </TooltipIconButton>
                {/* The pointer stays with the handle for the whole drag, and its tooltip would cover the text. */}
                <Tooltip disabled={drag !== null}>
                  <TooltipTrigger
                    render={
                      <Button
                        {...{ [HANDLE_ATTRIBUTE]: '' }}
                        ref={handleRef}
                        variant="ghost"
                        size="icon"
                        tabIndex={-1}
                        aria-label={t('menu')}
                        aria-haspopup="menu"
                        aria-expanded={menuOpen}
                        className={`${FIELD_BUTTON} size-6 cursor-grab p-1`}
                        onClick={blocks.openMenu}
                      />
                    }
                  >
                    <GripVertical aria-hidden />
                  </TooltipTrigger>
                  <TooltipContent side="top">{t('menu')}</TooltipContent>
                </Tooltip>
              </div>
              {place.table !== null && (
                <TableEdges
                  editor={editor}
                  centre={place.centre}
                  table={place.table}
                />
              )}
            </div>
          )}
          {drag !== null && drag.line !== null && (
            <div
              aria-hidden
              className="bg-foreground pointer-events-none absolute end-0 start-0 h-0.5 -translate-y-1/2 pointer-fine:start-6 pointer-fine:@min-[560px]:start-12"
              style={{ top: drag.line }}
            />
          )}
        </BlockFieldRoom>
      </div>
      <BlockMenu editor={editor} handle={handleRef} />
    </>
  );
}

/** «+» under the last row and at the last column, in the empty room the cells keep there. */
function TableEdges({
  editor: { blocks },
  centre,
  table: { bottom, left, right },
}: {
  editor: BlockEditor;
  centre: number;
  table: NonNullable<Place['table']>;
}) {
  const t = useTranslations('agents.documents.editor.blocks');
  return (
    <>
      <div className={FIELD_LAYER} style={{ top: bottom - 8, left }}>
        <TooltipIconButton
          tooltip={t('rowBelow')}
          tabIndex={-1}
          className={FIELD_BUTTON}
          onClick={() => blocks.growTable('rowBelow')}
        >
          <Plus aria-hidden />
        </TooltipIconButton>
      </div>
      <div
        className={`${FIELD_LAYER} -translate-x-full -translate-y-1/2`}
        style={{ top: centre, left: right }}
      >
        <TooltipIconButton
          tooltip={t('columnRight')}
          tabIndex={-1}
          className={FIELD_BUTTON}
          onClick={() => blocks.growTable('columnRight')}
        >
          <Plus aria-hidden />
        </TooltipIconButton>
      </div>
    </>
  );
}
