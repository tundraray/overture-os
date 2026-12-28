import { useRef, useState } from 'react';
import { usePointerDrag, type PointerDragMove } from './use-pointer-drag';
import type { HistoryGroup, ListPlaceActions } from '@overture-os/client';
import type { HistoryEntry } from './history-groups';
import { SECTION_HEADER_ATTRIBUTE } from './section-header';
import { THREAD_LINK_SELECTOR, THREAD_ROW_ATTRIBUTE } from './history-focus';

/** Holds the section id on a section's group: the drop target of a drag (HO-04). */
export const SECTION_GROUP_ATTRIBUTE = 'data-section-group';

/** history-group.md: a press becomes a drag after this move. */
const DRAG_THRESHOLD_PX = 4;

/**
 * A drag in progress (HO-04): a conversation over a section it can go to, or a section over the gap it can be put in —
 * `gap` i stands before the i-th section, the last one after them all. A `null` target: a drop changes nothing.
 */
type ListDrag =
  | { kind: 'thread'; entryId: string; sectionId: string | null }
  | { kind: 'section'; sectionId: string; gap: number | null };

const sameDrag = (a: ListDrag | null, b: ListDrag | null): boolean =>
  JSON.stringify(a) === JSON.stringify(b);

type ListDragInput = {
  groups: readonly HistoryGroup<HistoryEntry>[];
  sections: readonly { id: string; name: string }[];
  places: Pick<ListPlaceActions, 'place' | 'moveSection'>;
};

/**
 * HO-04: a conversation dragged onto a section, a section dragged between the others — the menu's actions. Returns
 * the drag in progress, to draw, and the list's pointer-down handler.
 */
export function useListDrag({ groups, sections, places }: ListDragInput) {
  const [drag, setDrag] = useState<ListDrag | null>(null);
  // The drag as of the last move: the drop reads it whether or not the list has redrawn since.
  const dragRef = useRef<ListDrag | null>(null);
  const showDrag = (next: ListDrag | null): void => {
    dragRef.current = next;
    setDrag((shown) => (sameDrag(shown, next) ? shown : next));
  };

  const dragOf = ({ source, target, y }: PointerDragMove): ListDrag | null => {
    const targetId = target?.getAttribute(SECTION_GROUP_ATTRIBUTE) ?? null;
    const entryId =
      source
        .closest(`[${THREAD_ROW_ATTRIBUTE}]`)
        ?.getAttribute(THREAD_ROW_ATTRIBUTE) ?? null;
    if (entryId !== null) {
      const from = groups.find((group) =>
        group.entries.some((entry) => entry.id === entryId),
      );
      const own = from?.kind === 'section' ? from.section.id : null;
      return {
        kind: 'thread',
        entryId,
        sectionId: targetId === own ? null : targetId,
      };
    }
    const sectionId = source.getAttribute(SECTION_HEADER_ATTRIBUTE);
    if (sectionId === null) return null;
    const from = sections.findIndex((section) => section.id === sectionId);
    const over = sections.findIndex((section) => section.id === targetId);
    if (target === null || over === -1)
      return { kind: 'section', sectionId, gap: null };
    const rect = target.getBoundingClientRect();
    const gap = y < rect.top + rect.height / 2 ? over : over + 1;
    // The gaps on either side of the dragged section leave it where it is: no line there.
    return {
      kind: 'section',
      sectionId,
      gap: gap === from || gap === from + 1 ? null : gap,
    };
  };

  // The same store actions as the menu items: a pinned conversation put in a section is no longer pinned (AC-01.2).
  const drop = (dropped: ListDrag): void => {
    if (dropped.kind === 'thread') {
      const entry = groups
        .flatMap((group) => group.entries)
        .find((candidate) => candidate.id === dropped.entryId);
      if (entry?.remoteId === undefined || dropped.sectionId === null) return;
      void places.place(entry.remoteId, {
        place: 'section',
        sectionId: dropped.sectionId,
      });
      return;
    }
    const from = sections.findIndex(
      (section) => section.id === dropped.sectionId,
    );
    const section = sections[from];
    if (section === undefined || dropped.gap === null) return;
    void places.moveSection(
      section,
      dropped.gap > from ? dropped.gap - 1 : dropped.gap,
    );
  };

  const onPointerDown = usePointerDrag({
    sourceSelector: `${THREAD_LINK_SELECTOR}, [${THREAD_ROW_ATTRIBUTE}], [${SECTION_HEADER_ATTRIBUTE}]`,
    targetSelector: `[${SECTION_GROUP_ATTRIBUTE}]`,
    threshold: DRAG_THRESHOLD_PX,
    onMove: (move) => showDrag(dragOf(move)),
    onEnd: ({ target }) => {
      const dropped = dragRef.current;
      showDrag(null);
      if (dropped !== null && target !== null) drop(dropped);
    },
  });

  return { drag, onPointerDown };
}
