'use client';

import { useEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import {
  ArrowDownIcon,
  ArrowUpIcon,
  MoreHorizontalIcon,
  PencilIcon,
  Trash2Icon,
} from 'lucide-react';
import { useTranslations } from 'next-intl';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { SidebarGroupLabel, SidebarMenuAction } from '@/components/ui/sidebar';
import { cn } from '@/lib/utils';
import { MENU_ROW } from '../notifications/thread-notifications-menu';
import { ThreadTitleField } from '../thread-title-field';

/** Holds the section id on its «⋯»: the list finds the button by it. */
export const SECTION_ACTIONS_ATTRIBUTE = 'data-section-actions';

/** Holds the section id on its header: a drag of the section starts there (HO-04). */
export const SECTION_HEADER_ATTRIBUTE = 'data-section-header';

/** The drop-target section's name turns `--foreground`; the list sets the attribute on the section's group. */
export const SECTION_DROP_TARGET_ATTRIBUTE = 'data-drop-target';

export type SectionMove = 'up' | 'down';

export type SectionHeaderProps = {
  section: { id: string; name: string };
  /** The id of the `h2`: the section's list is labelled by it. */
  headingId: string;
  /** "Move up" is not offered on the first section, "Move down" not on the last. */
  first: boolean;
  last: boolean;
  /** A trimmed, non-empty, changed name; resolves once the server answered. */
  onRename: (name: string) => Promise<boolean>;
  /** Resolves with whether the new order is saved. */
  onMove: (move: SectionMove) => Promise<boolean>;
  /** "Delete section": the list opens the MC-4 dialog. */
  onRequestDelete: () => void;
};

/**
 * HO-02, history-group.md: the section's name as an `h2` and its «⋯» menu — Rename (the name swaps for the rename
 * field), Move up, Move down, Delete section. Focus comes back to «⋯» after the field closes and after a move.
 */
export function SectionHeader({
  section,
  headingId,
  first,
  last,
  onRename,
  onMove,
  onRequestDelete,
}: SectionHeaderProps) {
  const t = useTranslations('shell.section');
  const actionsRef = useRef<HTMLButtonElement>(null);
  const [renaming, setRenaming] = useState(false);
  const [picked, setPicked] = useState<'rename' | null>(null);
  // Bumped when focus must go back to «⋯»: after the field closes and after a move redraws the order.
  const [focusActions, setFocusActions] = useState(0);
  const actionsProps = { [SECTION_ACTIONS_ATTRIBUTE]: section.id };
  const headerProps = { [SECTION_HEADER_ATTRIBUTE]: section.id };

  useEffect(() => {
    if (focusActions > 0) actionsRef.current?.focus();
  }, [focusActions]);

  const closeField = (): void => {
    setRenaming(false);
    setFocusActions((count) => count + 1);
  };

  const move = async (direction: SectionMove): Promise<void> => {
    if (await onMove(direction)) setFocusActions((count) => count + 1);
  };

  if (renaming) {
    return (
      <div>
        <ThreadTitleField
          label={t('nameLabel')}
          initialTitle={section.name}
          requiredText={t('nameRequired')}
          onSave={(name) => {
            void onRename(name);
            closeField();
          }}
          onCancel={closeField}
        />
      </div>
    );
  }

  return (
    <div {...headerProps} className="group/menu-item relative">
      <SidebarGroupLabel
        id={headingId}
        render={<h2 />}
        className="pr-8 font-medium text-muted-foreground group-data-[drop-target]/section:text-foreground"
      >
        <span className="truncate">{section.name}</span>
      </SidebarGroupLabel>
      <DropdownMenu onOpenChange={(open) => open && setPicked(null)}>
        <DropdownMenuTrigger
          render={
            <SidebarMenuAction
              ref={actionsRef}
              {...actionsProps}
              showOnHover
              aria-label={t('actions', { name: section.name })}
              aria-haspopup="menu"
              className="size-6 pointer-coarse:opacity-100 touch:size-9 [&>svg]:size-3.5"
            />
          }
        >
          <MoreHorizontalIcon aria-hidden />
        </DropdownMenuTrigger>
        {/* "Rename" swaps the header for the field at once: the closing menu must not take focus back to «⋯». */}
        <DropdownMenuContent
          align="end"
          finalFocus={picked === null}
          className="w-auto min-w-45"
        >
          <DropdownMenuItem
            className={MENU_ROW}
            onClick={() => {
              flushSync(() => setPicked('rename'));
              setRenaming(true);
            }}
          >
            <PencilIcon aria-hidden />
            {t('rename')}
          </DropdownMenuItem>
          {!first && (
            <DropdownMenuItem
              className={MENU_ROW}
              onClick={() => void move('up')}
            >
              <ArrowUpIcon aria-hidden />
              {t('moveUp')}
            </DropdownMenuItem>
          )}
          {!last && (
            <DropdownMenuItem
              className={MENU_ROW}
              onClick={() => void move('down')}
            >
              <ArrowDownIcon aria-hidden />
              {t('moveDown')}
            </DropdownMenuItem>
          )}
          <DropdownMenuSeparator />
          <DropdownMenuItem
            variant="destructive"
            onClick={onRequestDelete}
            className={cn(
              MENU_ROW,
              'data-highlighted:bg-destructive data-highlighted:text-destructive-foreground data-highlighted:*:[svg]:text-destructive-foreground',
            )}
          >
            <Trash2Icon aria-hidden />
            {t('delete')}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}
