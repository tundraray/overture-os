import { useEffect, useRef, useState, type RefObject } from 'react';
import type { TrackerTaskStatus } from '@overture-os/contracts';
import { usePointerDrag, type PointerDragMove } from '@/hooks/use-pointer-drag';
import { dropStatus } from './board-columns';

/** Holds the task id on a card: the source of a drag. */
export const BOARD_CARD_ATTRIBUTE = 'data-board-card';

/** Holds the status on a column: the drop target of a drag. */
export const BOARD_COLUMN_ATTRIBUTE = 'data-board-column';

/** tracker-board.md «Тащат карточку»: a press becomes a drag after this move. */
const DRAG_THRESHOLD_PX = 4;

/** The strip at either side of the board where a dragged card scrolls it sideways, and the scroll per frame. */
const EDGE_PX = 48;
const EDGE_SCROLL_PX = 12;

/**
 * A card being dragged: `over` — the column a release would move it to, `null` when a release changes nothing. The
 * copy keeps the card's size and the pointer's place on it.
 */
export type BoardDrag = {
  taskId: string;
  over: TrackerTaskStatus | null;
  width: number;
  offsetX: number;
  offsetY: number;
  x: number;
  y: number;
};

type BoardDragInput = {
  boardRef: RefObject<HTMLElement | null>;
  /** The column a card stands in now: its pending status after a move. */
  statusOf: (taskId: string) => TrackerTaskStatus | undefined;
  /** The move a status button makes (KD-3). */
  onDrop: (taskId: string, status: TrackerTaskStatus) => void;
};

/**
 * KD-3: a card dragged with a mouse onto another column takes its status by the same move as its status button. The
 * board scrolls sideways while the pointer stands at its edge. Returns the drag in progress, to draw, the board's
 * pointer-down handler and the ref of the copy that follows the pointer.
 */
export function useBoardDrag({ boardRef, statusOf, onDrop }: BoardDragInput) {
  const [drag, setDrag] = useState<BoardDrag | null>(null);
  const ghostRef = useRef<HTMLDivElement>(null);
  const pointerX = useRef<number | null>(null);
  const frame = useRef<number | null>(null);

  const stopEdgeScroll = (): void => {
    pointerX.current = null;
    if (frame.current !== null) cancelAnimationFrame(frame.current);
    frame.current = null;
  };
  useEffect(() => stopEdgeScroll, []);

  // Scrolling the board fires `scroll`, and the drag module reports the column under the pointer again.
  const edgeScroll = (): void => {
    const board = boardRef.current;
    const x = pointerX.current;
    if (board === null || x === null) {
      frame.current = null;
      return;
    }
    const { left, right } = board.getBoundingClientRect();
    if (x < left + EDGE_PX) board.scrollLeft -= EDGE_SCROLL_PX;
    else if (x > right - EDGE_PX) board.scrollLeft += EDGE_SCROLL_PX;
    frame.current = requestAnimationFrame(edgeScroll);
  };

  // The dragged card and the column a release over `target` would move it to.
  const dropOf = (
    source: HTMLElement,
    target: HTMLElement | null,
  ): { taskId: string; over: TrackerTaskStatus | null } | null => {
    const taskId = source.getAttribute(BOARD_CARD_ATTRIBUTE);
    const from = taskId === null ? undefined : statusOf(taskId);
    if (taskId === null || from === undefined) return null;
    const over = dropStatus(
      from,
      target?.getAttribute(BOARD_COLUMN_ATTRIBUTE) ?? null,
    );
    return { taskId, over };
  };

  const onMove = ({ source, target, x, y }: PointerDragMove): void => {
    const drop = dropOf(source, target);
    if (drop === null) return;
    const { taskId, over } = drop;
    pointerX.current = x;
    frame.current ??= requestAnimationFrame(edgeScroll);
    ghostRef.current?.style.setProperty(
      'transform',
      `translate(${x}px, ${y}px)`,
    );
    setDrag((shown) => {
      if (shown?.taskId === taskId)
        return shown.over === over ? shown : { ...shown, over };
      const rect = source.getBoundingClientRect();
      return {
        taskId,
        over,
        width: rect.width,
        offsetX: x - rect.left,
        offsetY: y - rect.top,
        x,
        y,
      };
    });
  };

  const onPointerDown = usePointerDrag({
    sourceSelector: `[${BOARD_CARD_ATTRIBUTE}]`,
    targetSelector: `[${BOARD_COLUMN_ATTRIBUTE}]`,
    threshold: DRAG_THRESHOLD_PX,
    onMove,
    onEnd: ({ source, target }) => {
      stopEdgeScroll();
      setDrag(null);
      const drop = dropOf(source, target);
      if (drop !== null && drop.over !== null) onDrop(drop.taskId, drop.over);
    },
  });

  return { drag, ghostRef, onPointerDown };
}
