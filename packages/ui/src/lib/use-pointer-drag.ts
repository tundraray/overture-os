'use client';

import { useEffect, useRef, type PointerEvent } from 'react';

/** Where a drag is now: the element it started from, the drop target under the pointer and the pointer itself. */
export type PointerDragMove = {
  source: HTMLElement;
  target: HTMLElement | null;
  x: number;
  y: number;
};

export type PointerDragOptions = {
  /** The elements a drag starts from; a press on a button or a field inside one starts none, and a source
   * that is a button itself starts one. */
  sourceSelector: string;
  /** The drop targets: the closest one to the element under the pointer receives the drop. */
  targetSelector: string;
  /** The move in px after which a press becomes a drag; the component spec sets it. */
  threshold: number;
  /** Every move of a started drag, and a scroll under it. */
  onMove: (move: PointerDragMove) => void;
  /** The drag ended: released over `target`, or `target: null` — released elsewhere, cancelled by Esc or by the browser. */
  onEnd: (end: { source: HTMLElement; target: HTMLElement | null }) => void;
};

/** A press here belongs to the control, never to a drag of the source around it; a control that is the source drags. */
const NO_DRAG_START = 'button, input, textarea, select, [contenteditable]';

const blockClick = (event: MouseEvent): void => {
  event.preventDefault();
  event.stopPropagation();
};

/**
 * Drags an element to a drop target with a mouse or touchpad. A finger never drags: it scrolls, and
 * the same action is in a menu. The drag starts once the pointer moved `threshold` px, captures the pointer on the
 * source and stops the browser's own drag of a link. The click that follows a drag is swallowed, so a link in the
 * source does not open; a press without a drag clicks as usual. The caller draws the drag and acts on the drop.
 *
 * Returns the `onPointerDown` handler for the element that holds the sources.
 */
export function usePointerDrag(
  options: PointerDragOptions,
): (event: PointerEvent<HTMLElement>) => void {
  const latest = useRef(options);

  useEffect(() => {
    latest.current = options;
  });

  // Ends the press in progress: its listeners go, and so does a pending click block.
  const stop = useRef<(() => void) | null>(null);
  useEffect(() => () => stop.current?.(), []);

  return (event) => {
    if (
      event.pointerType !== 'mouse' ||
      event.button !== 0 ||
      !(event.target instanceof Element)
    ) {
      return;
    }

    // A press whose release never reached the page (let go outside the window before any drag) ends here.
    stop.current?.();
    const pressed = event.target;
    const source = pressed.closest<HTMLElement>(latest.current.sourceSelector);
    const control = pressed.closest(NO_DRAG_START);
    if (
      source === null ||
      (control !== null && control !== source && source.contains(control))
    ) {
      return;
    }

    const { pointerId, clientX: startX, clientY: startY } = event;
    let dragging = false;
    let x = startX;
    let y = startY;

    const targetAt = (): HTMLElement | null =>
      document
        .elementFromPoint(x, y)
        ?.closest<HTMLElement>(latest.current.targetSelector) ?? null;

    const report = (): void =>
      latest.current.onMove({ source, target: targetAt(), x, y });

    // The click after a drag lands once the button is up: the block lasts until the task after that.
    const unblockClick = (): void => {
      window.removeEventListener('click', blockClick, true);
      window.removeEventListener('pointerup', releaseClick, true);
    };

    const releaseClick = (up: globalThis.PointerEvent): void => {
      if (up.pointerId !== pointerId) return;

      window.removeEventListener('pointerup', releaseClick, true);
      setTimeout(unblockClick, 0);
    };

    const end = (target: HTMLElement | null): void => {
      const dragged = dragging;
      removeListeners();
      stop.current = null;
      if (dragged) latest.current.onEnd({ source, target });
    };

    const onPointerMove = (move: globalThis.PointerEvent): void => {
      if (move.pointerId !== pointerId) return;

      x = move.clientX;
      y = move.clientY;

      if (!dragging) {
        if (Math.hypot(x - startX, y - startY) < latest.current.threshold) {
          return;
        }

        dragging = true;
        source.setPointerCapture(pointerId);
        window.getSelection()?.removeAllRanges();
        window.addEventListener('click', blockClick, true);
        window.addEventListener('pointerup', releaseClick, true);
      }

      report();
    };

    const onPointerUp = (up: globalThis.PointerEvent): void => {
      if (up.pointerId === pointerId) end(dragging ? targetAt() : null);
    };

    const onPointerCancel = (cancel: globalThis.PointerEvent): void => {
      if (cancel.pointerId !== pointerId) return;

      // No click follows a cancelled pointer.
      unblockClick();
      end(null);
    };

    const onKeyDown = (key: KeyboardEvent): void => {
      if (key.key !== 'Escape' || !dragging) return;

      key.preventDefault();
      key.stopPropagation();

      if (source.hasPointerCapture(pointerId)) {
        source.releasePointerCapture(pointerId);
      }

      end(null);
    };

    const onScroll = (): void => {
      if (dragging) report();
    };

    const preventDefault = (native: Event): void => native.preventDefault();

    // A link would start the browser's own drag of its address; a header would select its text.
    const removeListeners = (): void => {
      window.removeEventListener('pointermove', onPointerMove, true);
      window.removeEventListener('pointerup', onPointerUp, true);
      window.removeEventListener('pointercancel', onPointerCancel, true);
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('scroll', onScroll, true);
      window.removeEventListener('dragstart', preventDefault, true);
      window.removeEventListener('selectstart', preventDefault, true);
    };

    window.addEventListener('pointermove', onPointerMove, true);
    window.addEventListener('pointerup', onPointerUp, true);
    window.addEventListener('pointercancel', onPointerCancel, true);
    window.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('scroll', onScroll, true);
    window.addEventListener('dragstart', preventDefault, true);
    window.addEventListener('selectstart', preventDefault, true);

    stop.current = () => {
      removeListeners();
      unblockClick();
      stop.current = null;
    };
  };
}
