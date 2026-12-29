'use client';

import {
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from 'react';
import { useTranslations } from 'use-intl';
import { ConfirmDialog } from './confirm-dialog';
import type { HistoryGroup, ListPlaceActions } from '@overture-os/client';
import { linkOfRow, THREAD_LINK_SELECTOR } from './history-focus';
import { SECTION_ACTIONS_ATTRIBUTE } from './section-header';
import type { HistoryEntry } from './history-groups';

export type SectionGroup = Extract<
  HistoryGroup<HistoryEntry>,
  { kind: 'section' }
>;

function sectionActionsOf(
  root: HTMLElement,
  sectionId: string,
): HTMLElement | null {
  return (
    Array.from(
      root.querySelectorAll<HTMLElement>(`[${SECTION_ACTIONS_ATTRIBUTE}]`),
    ).find(
      (button) => button.getAttribute(SECTION_ACTIONS_ATTRIBUTE) === sectionId,
    ) ?? null
  );
}

/** The stops of the list in focus order that the section deletion's focus may land on. */
const LIST_STOP_SELECTOR = `${THREAD_LINK_SELECTOR}, [${SECTION_ACTIONS_ATTRIBUTE}]`;

/** A section asked to be deleted, and where focus goes once the MC-4 dialog closes. */
type SectionDeletion = {
  section: { id: string; name: string };
  /** The conversation first in the section: its link in the date groups takes focus after the deletion. */
  firstEntryId: string | null;
  /** The list's next stop after an empty section. */
  next: HTMLElement | null;
  deleted: boolean;
};

type SectionDeletionInput = {
  rootRef: RefObject<HTMLElement | null>;
  deleteSection: ListPlaceActions['deleteSection'];
};

/**
 * MC-4: a section's deletion — the request from its menu, the confirmation dialog and where focus goes once the
 * dialog closes. Returns the request and the dialog to render.
 */
export function useSectionDeletion({
  rootRef,
  deleteSection,
}: SectionDeletionInput): {
  requestSectionDelete: (group: SectionGroup) => void;
  sectionDeleteDialog: ReactNode;
} {
  const t = useTranslations('shell');
  // The deletion outlives `sectionDeleteOpen` so the dialog keeps its text through the exit animation.
  const [sectionDeletion, setSectionDeletion] =
    useState<SectionDeletion | null>(null);
  const [sectionDeleteOpen, setSectionDeleteOpen] = useState(false);
  // Read by the dialog as it closes, when the list is already redrawn: the deleted section's first conversation,
  // the next stop after an empty one, or «⋯» of the section when it stays.
  const sectionDeletionRef = useRef<SectionDeletion | null>(null);
  const sectionDeleteFocus = useMemo(
    () => ({
      get current(): HTMLElement | null {
        const deletion = sectionDeletionRef.current;
        const root = rootRef.current;
        if (deletion === null || root === null) return null;
        if (!deletion.deleted)
          return sectionActionsOf(root, deletion.section.id);
        return deletion.firstEntryId === null
          ? deletion.next
          : linkOfRow(root, deletion.firstEntryId);
      },
    }),
    [rootRef],
  );

  const requestSectionDelete = (group: SectionGroup): void => {
    const root = rootRef.current;
    const own = root === null ? null : sectionActionsOf(root, group.section.id);
    const stops =
      root === null
        ? []
        : Array.from(root.querySelectorAll<HTMLElement>(LIST_STOP_SELECTOR));
    const deletion: SectionDeletion = {
      section: group.section,
      firstEntryId: group.entries[0]?.id ?? null,
      next: own === null ? null : (stops[stops.indexOf(own) + 1] ?? null),
      deleted: false,
    };
    sectionDeletionRef.current = deletion;
    setSectionDeletion(deletion);
    setSectionDeleteOpen(true);
  };

  const sectionDeleteDialog =
    sectionDeletion === null ? null : (
      <ConfirmDialog
        open={sectionDeleteOpen}
        onOpenChange={setSectionDeleteOpen}
        title={t('section.deleteTitle')}
        body={t('section.deleteBody', {
          name: sectionDeletion.section.name,
        })}
        confirmLabel={t('section.deleteConfirm')}
        // The store reports a refusal itself (MC-6) and never rejects: the dialog closes either way.
        onConfirm={async () => {
          const deleted = await deleteSection(sectionDeletion.section.id);
          sectionDeletionRef.current = { ...sectionDeletion, deleted };
        }}
        renderError={() => (
          <p role="alert">{t('thread.sectionDeleteFailed')}</p>
        )}
        returnFocus={sectionDeleteFocus}
      />
    );

  return { requestSectionDelete, sectionDeleteDialog };
}
