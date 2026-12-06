'use client';

import { useEffect, useRef, useState, type MouseEvent } from 'react';
import { flushSync } from 'react-dom';
import {
  ArchiveIcon,
  BellOffIcon,
  CheckIcon,
  Columns2Icon,
  FileUpIcon,
  FolderInputIcon,
  FolderMinusIcon,
  FolderPlusIcon,
  GitBranchIcon,
  MailIcon,
  MailOpenIcon,
  MoreHorizontalIcon,
  PencilIcon,
  PinIcon,
  PinOffIcon,
  SparklesIcon,
  SquareCheckIcon,
  SquareMinusIcon,
  Trash2Icon,
} from 'lucide-react';
import { useTranslations } from 'next-intl';
import type {
  ConversationState,
  ThreadPlaceRequest,
} from '@overture-os/contracts';
import { ConversationStateGlyph } from '@/components/agent-status';
import { ShimmerLabel } from '@/components/surfaces';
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
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import {
  SidebarMenuAction,
  SidebarMenuButton,
  SidebarMenuItem,
  useSidebar,
} from '@/components/ui/sidebar';
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip';
import {
  focusShellTarget,
  isFinePointer,
  shellTargetElement,
} from '@/lib/focus';
import { threadPath } from '@/lib/shell-route';
import type { ThreadListEntry } from '@/features/shell/history/group-threads';
import { useMediaQuery } from '@/features/shell/use-media-query';
import { cn } from '@/lib/utils';
import { ShellLink } from '@/components/shell-link';
import { selectedPillElement } from '@/features/shell/workspace/workspace-panel';
import {
  isSilent,
  ThreadNotificationsMenu,
  type RowNotifications,
} from '../notifications/thread-notifications-menu';
import { ThreadTitleField } from '@/components/thread-title-field';
import {
  CopyThreadLinkItem,
  MENU_ROW,
  THREAD_LINK_ATTRIBUTE,
} from '@/components/thread-menu';
import { ExportThreadItem } from '@/components/export-thread';
import type { Mark, MarkItems } from './mark-items';

/** Holds the thread id on a row (`li`): the list finds a row's link and «⋯» by it. */
export const THREAD_ROW_ATTRIBUTE = 'data-thread-row';

/** Marks the SB-07 «⋯» button of a row. */
export const THREAD_ACTIONS_ATTRIBUTE = 'data-thread-actions';

/** The row's place in the list and what its menu does with it (history-organisation HO-03). */
export type RowPlace = {
  pinned: boolean;
  /** The section the conversation lies in; `null` — pinned or in the date groups. */
  sectionId: string | null;
  /** The employee's sections in his order: the choices of "Move to section". */
  sections: readonly { id: string; name: string }[];
  /** "Pin", "Unpin", a section, "Remove from section": the list saves the place. */
  onPlace: (request: ThreadPlaceRequest) => void;
  /** "New section": the list opens the new section's field for this conversation. */
  onNewSection: () => void;
};

/**
 * The row's part in the selection (read-marks KD-6): Ctrl/⌘-click and "Select" toggle it, Shift-click adds the rows
 * from the last selected one.
 */
export type RowSelection = {
  selected: boolean;
  onSelect: (mode: 'toggle' | 'range') => void;
};

/** Hover time before the full-title tooltip opens (UXRD 6.5 Truncated). */
const TOOLTIP_DELAY_MS = 500;

export type ThreadHistoryItemProps = {
  entry: ThreadListEntry;
  /** The state mark the row shows (IM-09): the list hides "new answer" and "failed" of a conversation on screen. */
  state: ConversationState | null;
  /** The thread open in the main area: the `--state-active` fill and `aria-current="page"`. */
  isActive: boolean;
  /** The title is still awaited (reply running or title poll pending): "New chat" shimmers. */
  titlePending: boolean;
  /** A trimmed, non-empty, changed title from SB-08; failures are reported and rolled back by the list adapter. */
  onRename: (title: string) => void;
  /** "Delete" in the «⋯» menu: the list opens DLG-01 for this thread. */
  onRequestDelete: () => void;
  /** "Fork chat" in the «⋯» menu (create-and-test FK-01): the list forks the thread and opens the fork. */
  onFork: () => void;
  /**
   * "Open beside" in the «⋯» menu (feed-widgets FW-12): the list opens the conversation as the beside conversation's
   * tab, with «⋯» as its opener.
   */
  onOpenBeside: (opener: HTMLElement | null) => void;
  /** "Archive" in the «⋯» menu (HO-05): the list hides the row, moves focus and offers "Restore". */
  onArchive: () => void;
  /** The submenu "Notifications" (live-feed LF-05) and the mark ", notifications off" (LF-06). */
  notifications: RowNotifications;
  place: RowPlace;
  /** The row is being dragged onto a section (HO-04): it fades to 50 %. */
  dragged?: boolean;
  /** The mark items the menu offers (read-marks KD-7); a pick does not open the conversation. */
  marks: MarkItems;
  onMark: (mark: Mark) => void;
  /** "Update title": the list asks the server for a title from the last messages (read-marks KD-5). */
  onUpdateTitle: () => void;
  selection: RowSelection;
};

/**
 * SB-06: one row of the thread list, a link to `/chat/<id>`. A title cut by the row width
 * opens a tooltip with the full title (AC-01.6). SB-07 «⋯» opens the row menu; "Rename" swaps the
 * title for the SB-08 field at once, and focus returns to the link once the field closes (UXRD 7.4);
 * "Delete" asks the list for DLG-01.
 */
export function ThreadHistoryItem({
  entry,
  state,
  isActive,
  titlePending,
  onRename,
  onRequestDelete,
  onFork,
  onOpenBeside,
  onArchive,
  notifications,
  place,
  dragged = false,
  marks,
  onMark,
  onUpdateTitle,
  selection,
}: ThreadHistoryItemProps) {
  const t = useTranslations('shell.thread');
  const { isMobile, setOpenMobile } = useSidebar();
  const rowRef = useRef<HTMLLIElement>(null);
  const labelRef = useRef<HTMLSpanElement>(null);
  const [tooltipOpen, setTooltipOpen] = useState(false);
  const [editing, setEditing] = useState(false);
  // The menu item that takes focus away from «⋯»: the menu reads it when it closes.
  const [picked, setPicked] = useState<
    'rename' | 'fork' | 'newSection' | 'archive' | 'beside' | null
  >(null);
  const actionsRef = useRef<HTMLButtonElement>(null);
  // FW-12: not for the conversation in the main area, which is already on screen (AC-11.5, Invariant 2).
  const opensBeside = !isActive && entry.remoteId !== undefined;
  const focusLinkAfterEdit = useRef(false);
  const label = entry.title ?? t('untitled');
  const silent = isSilent(entry.notificationLevel, notifications.defaultLevel);
  const linkProps = { [THREAD_LINK_ATTRIBUTE]: '' };
  const rowProps = { [THREAD_ROW_ATTRIBUTE]: entry.id };
  const actionsProps = { [THREAD_ACTIONS_ATTRIBUTE]: '' };

  useEffect(() => {
    if (editing || !focusLinkAfterEdit.current) return;
    focusLinkAfterEdit.current = false;
    rowRef.current
      ?.querySelector<HTMLElement>(`[${THREAD_LINK_ATTRIBUTE}]`)
      ?.focus();
  }, [editing]);

  const closeField = (): void => {
    focusLinkAfterEdit.current = true;
    setEditing(false);
  };

  const isTruncated = (): boolean => {
    const element = labelRef.current;
    return element !== null && element.scrollWidth > element.clientWidth;
  };

  // UXRD 7.4: a click with a fine pointer focuses the composer; a tap or a pick from the drawer focuses HD-03;
  // Enter on the link (`detail === 0`) leaves focus on the link.
  // read-marks KD-6: a click with Ctrl, ⌘ or Shift selects the row instead of opening it, here or in a new tab.
  const onLinkClick = (event: MouseEvent<HTMLAnchorElement>): void => {
    if (event.ctrlKey || event.metaKey || event.shiftKey) {
      event.preventDefault();
      selection.onSelect(event.shiftKey ? 'range' : 'toggle');
      return;
    }
    if (isMobile) {
      setOpenMobile(false);
      focusShellTarget('page-title');
      return;
    }
    if (event.detail === 0) return;
    focusShellTarget(isFinePointer() ? 'composer' : 'page-title');
  };

  // A thread promoted at the first send has no server id for a few hundred milliseconds: the row shows without a link.
  const target =
    entry.remoteId === undefined ? (
      <div aria-current={isActive ? 'page' : undefined} />
    ) : (
      <ShellLink
        {...linkProps}
        href={threadPath(entry.remoteId)}
        aria-current={isActive ? 'page' : undefined}
        onClick={onLinkClick}
        // Shift-click would select the text between the rows.
        onMouseDown={(event) => event.shiftKey && event.preventDefault()}
      />
    );

  if (editing) {
    return (
      <SidebarMenuItem ref={rowRef} {...rowProps}>
        <ThreadTitleField
          label={t('titleLabel')}
          initialTitle={label}
          onSave={(title) => {
            onRename(title);
            closeField();
          }}
          onCancel={closeField}
        />
      </SidebarMenuItem>
    );
  }

  return (
    <SidebarMenuItem
      ref={rowRef}
      {...rowProps}
      className={cn(dragged && 'opacity-50')}
    >
      <Tooltip
        open={tooltipOpen}
        onOpenChange={(open) => setTooltipOpen(open && isTruncated())}
      >
        <SidebarMenuButton
          isActive={isActive}
          // The Checked row (SB-06) keeps its fill under the pointer and over the open conversation's fill.
          className={cn(
            selection.selected &&
              'bg-state-checked hover:bg-state-checked data-active:bg-state-checked data-active:hover:bg-state-checked',
          )}
          render={<TooltipTrigger delay={TOOLTIP_DELAY_MS} render={target} />}
        >
          {selection.selected ? (
            <CheckIcon aria-hidden className="text-foreground" />
          ) : (
            <>
              {entry.origin === 'fork' && (
                <GitBranchIcon aria-hidden className="text-muted-foreground" />
              )}
              {entry.origin === 'import' && (
                <FileUpIcon aria-hidden className="text-muted-foreground" />
              )}
            </>
          )}
          {/* Fills the row so the state mark sits at its end, just before «⋯» (IM-09); the mark ", notifications
              off" follows the title, which is cut earlier by its width (live-feed LF-06). */}
          <span className="flex min-w-0 flex-1 items-center gap-1.5">
            <ShimmerLabel
              ref={labelRef}
              className="min-w-0 truncate"
              active={entry.title === undefined && titlePending}
            >
              {label}
            </ShimmerLabel>
            {silent && (
              <BellOffIcon
                aria-hidden
                className="size-3.5 shrink-0 text-muted-foreground"
              />
            )}
          </span>
          {entry.origin !== null && (
            <span className="sr-only">
              {t(entry.origin === 'fork' ? 'forkMark' : 'importedMark')}
            </span>
          )}
          {silent && <span className="sr-only">{t('silentMark')}</span>}
          {state !== null && (
            <>
              <span className="sr-only">{t(`stateMark.${state}`)}</span>
              <ConversationStateGlyph
                state={state}
                label={t(`state.${state}`)}
              />
            </>
          )}
          {selection.selected && (
            <span className="sr-only">{t('selectedMark')}</span>
          )}
        </SidebarMenuButton>
        <TooltipContent side="right" align="center">
          {label}
        </TooltipContent>
      </Tooltip>
      <DropdownMenu onOpenChange={(open) => open && setPicked(null)}>
        <DropdownMenuTrigger
          ref={actionsRef}
          render={
            <SidebarMenuAction
              {...actionsProps}
              showOnHover
              aria-label={t('actions', { title: label })}
              aria-haspopup="menu"
              className={cn(
                isActive && 'md:opacity-100',
                'pointer-coarse:opacity-100',
              )}
            />
          }
        >
          <MoreHorizontalIcon aria-hidden />
        </DropdownMenuTrigger>
        {/* A fork opens in the main area: focus leaves «⋯» for the message field (FK-01); "Open beside" for the
            selected pill (UXRD KD-7). After "Rename" the menu moves no focus: with «⋯» gone it would hand it to the
            trigger of a menu opened earlier. */}
        <DropdownMenuContent
          align="end"
          finalFocus={
            picked === 'fork'
              ? () => shellTargetElement('composer')
              : picked === 'beside'
                ? () => selectedPillElement() ?? false
                : picked === null
          }
          className="w-auto min-w-45"
        >
          {opensBeside && (
            <>
              <DropdownMenuItem
                className={MENU_ROW}
                onClick={() => {
                  setPicked('beside');
                  // Below 768 px the menu's sheet and the list's drawer close; the panel opens as its shelf.
                  if (isMobile) setOpenMobile(false);
                  onOpenBeside(actionsRef.current);
                }}
              >
                <Columns2Icon aria-hidden />
                {t('openBeside')}
              </DropdownMenuItem>
              <DropdownMenuSeparator />
            </>
          )}
          {/* The row swaps to the field at once and takes the menu with it: waiting for the popup's exit
              animation delays the field's focus. The menu must render the pick before it leaves. */}
          <DropdownMenuItem
            onClick={() => {
              flushSync(() => setPicked('rename'));
              setEditing(true);
            }}
            className={MENU_ROW}
          >
            <PencilIcon aria-hidden />
            {t('rename')}
          </DropdownMenuItem>
          {entry.remoteId !== undefined && !entry.titleSetByHand && (
            <DropdownMenuItem className={MENU_ROW} onClick={onUpdateTitle}>
              <SparklesIcon aria-hidden />
              {t('updateTitle')}
            </DropdownMenuItem>
          )}
          <DropdownMenuItem
            className={MENU_ROW}
            onClick={() =>
              place.onPlace({ place: place.pinned ? 'dates' : 'pinned' })
            }
          >
            {place.pinned ? (
              <PinOffIcon aria-hidden />
            ) : (
              <PinIcon aria-hidden />
            )}
            {place.pinned ? t('unpin') : t('pin')}
          </DropdownMenuItem>
          <MoveToSectionMenu
            place={place}
            onNewSection={() => {
              // The list's field takes focus: the closing menu must not hand it back to «⋯».
              flushSync(() => setPicked('newSection'));
              place.onNewSection();
            }}
          />
          {entry.forkable && (
            <DropdownMenuItem
              className={MENU_ROW}
              onClick={() => {
                setPicked('fork');
                onFork();
              }}
            >
              <GitBranchIcon aria-hidden />
              {t('fork')}
            </DropdownMenuItem>
          )}
          <ThreadNotificationsMenu
            level={entry.notificationLevel}
            notifications={notifications}
          />
          {marks.read && (
            <DropdownMenuItem
              className={MENU_ROW}
              onClick={() => onMark('read')}
            >
              <MailOpenIcon aria-hidden />
              {t('markRead')}
            </DropdownMenuItem>
          )}
          {marks.unread && (
            <DropdownMenuItem
              className={MENU_ROW}
              onClick={() => onMark('unread')}
            >
              <MailIcon aria-hidden />
              {t('markUnread')}
            </DropdownMenuItem>
          )}
          {entry.remoteId !== undefined && (
            <DropdownMenuItem
              className={MENU_ROW}
              onClick={() => selection.onSelect('toggle')}
            >
              {selection.selected ? (
                <SquareMinusIcon aria-hidden />
              ) : (
                <SquareCheckIcon aria-hidden />
              )}
              {selection.selected ? t('deselect') : t('select')}
            </DropdownMenuItem>
          )}
          {entry.remoteId !== undefined && (
            <>
              <CopyThreadLinkItem threadId={entry.remoteId} />
              <ExportThreadItem threadId={entry.remoteId} title={entry.title} />
            </>
          )}
          <DropdownMenuSeparator />
          {/* The row leaves the list at once and takes the menu with it: the list moves focus (HO-05). */}
          {entry.remoteId !== undefined && (
            <DropdownMenuItem
              className={MENU_ROW}
              onClick={() => {
                flushSync(() => setPicked('archive'));
                onArchive();
              }}
            >
              <ArchiveIcon aria-hidden />
              {t('archive')}
            </DropdownMenuItem>
          )}
          {/* The dialog opens from the click, like the field above: no wait for the menu's exit animation. */}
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
    </SidebarMenuItem>
  );
}

/**
 * HO-03 "Move to section": the sections in their order with the current one checked, then under a line "New section"
 * and, for a conversation in a section, "Remove from section". Opens like "Notifications" beside the menu from 640 px.
 */
function MoveToSectionMenu({
  place,
  onNewSection,
}: {
  place: RowPlace;
  onNewSection: () => void;
}) {
  const t = useTranslations('shell.thread');
  const wide = useMediaQuery('(min-width: 640px)');
  const { sections, sectionId, onPlace } = place;
  return (
    <DropdownMenuSub>
      <DropdownMenuSubTrigger className={MENU_ROW}>
        <FolderInputIcon aria-hidden />
        {t('moveToSection')}
      </DropdownMenuSubTrigger>
      <DropdownMenuSubContent
        side={wide ? 'right' : 'top'}
        align={wide ? 'start' : 'end'}
        className="max-w-72 min-w-48"
      >
        {sections.length > 0 && (
          <>
            <DropdownMenuRadioGroup
              value={sectionId ?? ''}
              onValueChange={(value: unknown) => {
                const chosen = sections.find((section) => section.id === value);
                if (chosen !== undefined)
                  onPlace({ place: 'section', sectionId: chosen.id });
              }}
            >
              {sections.map((section) => (
                <DropdownMenuRadioItem
                  key={section.id}
                  value={section.id}
                  closeOnClick
                  className={MENU_ROW}
                >
                  <span className="truncate">{section.name}</span>
                </DropdownMenuRadioItem>
              ))}
            </DropdownMenuRadioGroup>
            <DropdownMenuSeparator />
          </>
        )}
        <DropdownMenuItem className={MENU_ROW} onClick={onNewSection}>
          <FolderPlusIcon aria-hidden />
          {t('newSection')}
        </DropdownMenuItem>
        {sectionId !== null && (
          <DropdownMenuItem
            className={MENU_ROW}
            onClick={() => onPlace({ place: 'dates' })}
          >
            <FolderMinusIcon aria-hidden />
            {t('removeFromSection')}
          </DropdownMenuItem>
        )}
      </DropdownMenuSubContent>
    </DropdownMenuSub>
  );
}
