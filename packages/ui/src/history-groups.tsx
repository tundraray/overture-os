'use client';

import {
  useEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from 'react';
import { useTranslations } from 'use-intl';
import {
  historyGroupKey,
  type HistoryGroup,
  type ListPlaceActions,
} from '@overture-os/client';
import type { ThreadPlaceRequest } from '@overture-os/contracts';
import { cn } from './utils';
import { ChatHistoryGroup } from './chat-sidebar';
import {
  actionsButtonOf,
  linkOfRow,
  THREAD_LINK_SELECTOR,
} from './history-focus';
import { ThreadTitleField } from './thread-title-field';
import { SECTION_GROUP_ATTRIBUTE, useListDrag } from './use-list-drag';
import { useSectionDeletion, type SectionGroup } from './use-section-deletion';
import {
  SECTION_DROP_TARGET_ATTRIBUTE,
  SectionHeader,
  type SectionHeaderProps,
} from './section-header';
import type { RowPlace } from './move-to-section-menu';

export type HistoryEntry = { id: string; remoteId: string | undefined };

type PlacementControls = {
  dragged: boolean;
  place: RowPlace;
};

/** Whether a group is where a place request puts the conversation. */
const isPlaceOf =
  (request: ThreadPlaceRequest) =>
  (group: HistoryGroup<HistoryEntry>): boolean => {
    if (request.place === 'pinned') return group.kind === 'pinned';
    if (request.place === 'dates') return group.kind === 'date';
    return group.kind === 'section' && group.section.id === request.sectionId;
  };

/** A conversation whose link takes focus once it is drawn in a group `into` accepts (UXRD, «Фокус после действий»). */
type FocusWhenPlaced = {
  entryId: string;
  into: (group: HistoryGroup<HistoryEntry>) => boolean;
};

/** ↑/↓ — previous/next thread link across group boundaries, Home/End — first/last; other keys are left alone. */
function moveFocusBetweenLinks(event: KeyboardEvent<HTMLElement>): void {
  const target = event.target;
  if (!(target instanceof HTMLElement) || !target.matches(THREAD_LINK_SELECTOR))
    return;
  const links = Array.from(
    event.currentTarget.querySelectorAll<HTMLElement>(THREAD_LINK_SELECTOR),
  );
  const index = links.indexOf(target);
  const last = links.length - 1;
  const nextIndex = {
    ArrowDown: Math.min(index + 1, last),
    ArrowUp: Math.max(index - 1, 0),
    Home: 0,
    End: last,
  }[event.key];
  if (nextIndex === undefined) return;
  event.preventDefault();
  links[nextIndex]?.focus();
}

export function HistoryGroups<Entry extends HistoryEntry>({
  groups,
  places,
  renderItem,
}: {
  groups: readonly HistoryGroup<Entry>[];
  places: ListPlaceActions;
  renderItem: (entry: Entry, controls: PlacementControls) => ReactNode;
}) {
  const t = useTranslations('shell');
  const rootRef = useRef<HTMLDivElement>(null);
  // HO-02 "New section": the conversation the field's section is made for.
  const [newSectionFor, setNewSectionFor] = useState<Entry | null>(null);
  const focusWhenPlaced = useRef<FocusWhenPlaced | null>(null);
  const { requestSectionDelete, sectionDeleteDialog } = useSectionDeletion({
    rootRef,
    deleteSection: places.deleteSection,
  });

  // A conversation placed from its menu: its link takes focus once it is drawn at its new place.
  useEffect(() => {
    const pending = focusWhenPlaced.current;
    const root = rootRef.current;
    if (pending === null || root === null) return;
    const group = groups.find((candidate) =>
      candidate.entries.some((entry) => entry.id === pending.entryId),
    );
    if (group === undefined || !pending.into(group)) return;
    focusWhenPlaced.current = null;
    linkOfRow(root, pending.entryId)?.focus();
  }, [groups]);

  const sections = groups.flatMap((group) =>
    group.kind === 'section' ? [group.section] : [],
  );

  const placeWithFocus = async (
    entry: Entry,
    request: ThreadPlaceRequest,
  ): Promise<void> => {
    if (entry.remoteId === undefined) return;
    focusWhenPlaced.current = { entryId: entry.id, into: isPlaceOf(request) };
    if (!(await places.place(entry.remoteId, request)))
      focusWhenPlaced.current = null;
  };

  const createSectionWith = async (
    entry: Entry,
    name: string,
  ): Promise<void> => {
    setNewSectionFor(null);
    if (entry.remoteId === undefined) return;
    const before = new Set(sections.map((section) => section.id));
    focusWhenPlaced.current = {
      entryId: entry.id,
      into: (group) =>
        group.kind === 'section' && !before.has(group.section.id),
    };
    if (!(await places.createSectionWith(entry.remoteId, name)))
      focusWhenPlaced.current = null;
  };

  const cancelNewSection = (entry: Entry): void => {
    setNewSectionFor(null);
    const root = rootRef.current;
    if (root !== null) actionsButtonOf(root, entry.id)?.focus();
  };

  const { drag, onPointerDown } = useListDrag({ groups, sections, places });

  const sectionControls = (group: SectionGroup): SectionControls => {
    const index = sections.findIndex(
      (section) => section.id === group.section.id,
    );
    const insert =
      drag?.kind === 'section' && drag.gap !== null ? drag.gap : null;
    return {
      first: index === 0,
      last: index === sections.length - 1,
      onRename: (name) => places.renameSection(group.section.id, name),
      onMove: (move) =>
        places.moveSection(
          group.section,
          move === 'up' ? index - 1 : index + 1,
        ),
      onRequestDelete: () => requestSectionDelete(group),
      dragged: drag?.kind === 'section' && drag.sectionId === group.section.id,
      dropTarget:
        drag?.kind === 'thread' && drag.sectionId === group.section.id,
      insertLine:
        insert === index
          ? 'before'
          : insert === sections.length && index === sections.length - 1
            ? 'after'
            : null,
    };
  };

  const renderRow = (entry: Entry, group: HistoryGroup<Entry>): ReactNode =>
    renderItem(entry, {
      dragged: drag?.kind === 'thread' && drag.entryId === entry.id,
      place: {
        pinned: group.kind === 'pinned',
        sectionId: group.kind === 'section' ? group.section.id : null,
        sections,
        onPlace: (request) => void placeWithFocus(entry, request),
        onNewSection: () => setNewSectionFor(entry),
      },
    });

  // The new section's field closes the block of sections, before the date groups.
  const fieldAt = groups.findIndex((group) => group.kind === 'date');
  const newSectionField =
    newSectionFor === null ? null : (
      <div className="px-2 pt-3">
        <ThreadTitleField
          label={t('section.nameLabel')}
          initialTitle={t('section.newName')}
          requiredText={t('section.nameRequired')}
          creating
          onSave={(name) => void createSectionWith(newSectionFor, name)}
          onCancel={() => cancelNewSection(newSectionFor)}
        />
      </div>
    );

  return (
    <div
      ref={rootRef}
      className="flex flex-col"
      onKeyDown={moveFocusBetweenLinks}
      onPointerDown={onPointerDown}
    >
      {groups.map((group, index) => (
        <ListGroup
          key={historyGroupKey(group)}
          group={group}
          before={index === fieldAt ? newSectionField : null}
          renderItem={(entry) => renderRow(entry, group)}
          section={group.kind === 'section' ? sectionControls(group) : null}
        />
      ))}
      {fieldAt === -1 && newSectionField}
      {sectionDeleteDialog}
    </div>
  );
}

type SectionControls = Pick<
  SectionHeaderProps,
  'first' | 'last' | 'onRename' | 'onMove' | 'onRequestDelete'
> & {
  /** The section is being dragged: its header and rows fade to 50 % (history-group.md, «Тащат раздел»). */
  dragged: boolean;
  /** A conversation dragged over the section would go in it (history-group.md, «Приёмник»). */
  dropTarget: boolean;
  /** Where the 2 px line of a dragged section's new place stands. */
  insertLine: 'before' | 'after' | null;
};

/** One group of the list: a date group or the pinned ones under their label, a section under its header (HO-01, HO-02). */
function ListGroup<Entry extends HistoryEntry>({
  group,
  before,
  renderItem,
  section,
}: {
  group: HistoryGroup<Entry>;
  /** The new section's field, standing just before this group. */
  before: ReactNode;
  renderItem: (entry: Entry) => ReactNode;
  section: SectionControls | null;
}) {
  const t = useTranslations('shell');
  const dragProps =
    group.kind === 'section' && section !== null
      ? {
          [SECTION_GROUP_ATTRIBUTE]: group.section.id,
          [SECTION_DROP_TARGET_ATTRIBUTE]: section.dropTarget ? '' : undefined,
        }
      : {};
  return (
    <>
      {before}
      <ChatHistoryGroup
        {...dragProps}
        className={cn(
          section?.dragged === true && 'opacity-50',
          section?.dropTarget === true && 'bg-state-hover',
        )}
        decoration={
          <>
            {section?.insertLine === 'before' && <InsertLine edge="top" />}
            {section?.insertLine === 'after' && <InsertLine edge="bottom" />}
          </>
        }
        heading={
          group.kind === 'section' && section !== null
            ? (headingId) => (
                <SectionHeader
                  section={group.section}
                  headingId={headingId}
                  first={section.first}
                  last={section.last}
                  onRename={section.onRename}
                  onMove={section.onMove}
                  onRequestDelete={section.onRequestDelete}
                />
              )
            : group.kind === 'date'
              ? t(`dateGroup.${group.key}`)
              : t('list.pinned')
        }
        emptyLabel={t('section.empty')}
      >
        {group.entries.map(renderItem)}
      </ChatHistoryGroup>
    </>
  );
}

/**
 * history-group.md, «Тащат раздел»: the 2 px `--ring` line in the 12 px gap between two groups — above the group, or
 * below the last section.
 */
function InsertLine({ edge }: { edge: 'top' | 'bottom' }) {
  return (
    <div
      aria-hidden
      className={cn(
        'pointer-events-none absolute inset-x-2 h-0.5 bg-ring',
        edge === 'top' ? 'top-[5px]' : '-bottom-[7px]',
      )}
    />
  );
}
