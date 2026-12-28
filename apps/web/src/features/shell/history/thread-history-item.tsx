'use client';

import {
  useSidebar,
  cn,
  ChatHistoryButton,
  ThreadHistoryRow,
  MENU_ROW,
  THREAD_LINK_ATTRIBUTE,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@overture-os/ui';
import { useRef, useState, type MouseEvent } from 'react';
import {
  BellOffIcon,
  CheckIcon,
  Columns2Icon,
  FolderInputIcon,
  FolderMinusIcon,
  FolderPlusIcon,
  MailIcon,
  MailOpenIcon,
  SquareCheckIcon,
  SquareMinusIcon,
} from 'lucide-react';
import { useTranslations } from 'next-intl';
import type {
  ConversationState,
  ThreadPlaceRequest,
} from '@overture-os/contracts';
import { ConversationStateGlyph } from '@/components/agent-status';
import { ShimmerLabel } from '@/components/surfaces';

import {
  focusShellTarget,
  isFinePointer,
  shellTargetElement,
} from '@/lib/focus';
import { threadPath } from '@/lib/shell-route';
import type { ThreadListEntry } from '@/features/shell/history/group-threads';
import { useMediaQuery } from '@/features/shell/use-media-query';
import { ShellLink } from '@/components/shell-link';
import { selectedPillElement } from '@/features/shell/workspace/workspace-panel';
import {
  isSilent,
  ThreadNotificationsMenu,
  type RowNotifications,
} from '../notifications/thread-notifications-menu';
import { useCopyThreadLink } from '@/components/thread-menu';
import { useExportThread } from '@/components/export-thread';
import type { Mark, MarkItems } from './mark-items';

/** The row's place in the list and what its menu does with it (history-organisation HO-03). */
export type RowPlace = {
  pinned: boolean;
  /** The section the conversation lies in; `null` — pinned or in the date groups. */
  sectionId: string | null;
  /** The user's sections in his order: the choices of "Move to section". */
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
  const copy = useCopyThreadLink();
  const exportThread = useExportThread();
  const remoteId = entry.remoteId;
  const labelRef = useRef<HTMLSpanElement>(null);
  const [tooltipOpen, setTooltipOpen] = useState(false);
  // FW-12: not for the conversation in the main area, which is already on screen (AC-11.5, Invariant 2).
  const opensBeside = !isActive && entry.remoteId !== undefined;
  const label = entry.title ?? t('untitled');
  const silent = isSilent(entry.notificationLevel, notifications.defaultLevel);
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
      <div />
    ) : (
      <ShellLink
        href={threadPath(entry.remoteId)}
        onClick={onLinkClick}
        // Shift-click would select the text between the rows.
        onMouseDown={(event) => event.shiftKey && event.preventDefault()}
      />
    );

  return (
    <ThreadHistoryRow
      threadId={entry.id}
      title={label}
      isActive={isActive}
      className={cn(dragged && 'opacity-50')}
      pinned={place.pinned}
      onRename={onRename}
      onUpdateTitle={
        remoteId && !entry.titleSetByHand ? onUpdateTitle : undefined
      }
      onTogglePin={place.onPlace}
      onFork={entry.forkable ? onFork : undefined}
      forkFocus={() => shellTargetElement('composer')}
      onArchive={remoteId ? onArchive : undefined}
      onCopyLink={remoteId ? () => void copy(remoteId) : undefined}
      onExport={
        remoteId ? () => void exportThread(remoteId, entry.title) : undefined
      }
      onRequestDelete={onRequestDelete}
      beforeRename={(takeFocus, actionsRef) =>
        opensBeside && (
          <>
            <DropdownMenuItem
              className={MENU_ROW}
              onClick={() => {
                takeFocus(() => selectedPillElement() ?? false);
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
        )
      }
      sectionMenu={(takeFocus) => (
        <MoveToSectionMenu
          place={place}
          onNewSection={() => {
            // The list's field takes focus: the closing menu must not hand it back to «⋯».
            takeFocus();
            place.onNewSection();
          }}
        />
      )}
      afterFork={
        <>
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
        </>
      }
    >
      <Tooltip
        open={tooltipOpen}
        onOpenChange={(open) => setTooltipOpen(open && isTruncated())}
      >
        <ChatHistoryButton
          {...{
            [THREAD_LINK_ATTRIBUTE]: remoteId === undefined ? undefined : '',
          }}
          isActive={isActive}
          // The Checked row (SB-06) keeps its fill under the pointer and over the open conversation's fill.
          className={cn(
            selection.selected &&
              'bg-state-checked hover:bg-state-checked data-active:bg-state-checked data-active:hover:bg-state-checked',
          )}
          render={<TooltipTrigger delay={TOOLTIP_DELAY_MS} render={target} />}
          origin={entry.origin}
          leading={
            selection.selected ? (
              <CheckIcon aria-hidden className="text-foreground" />
            ) : undefined
          }
          afterLabel={
            silent && (
              <BellOffIcon
                aria-hidden
                className="size-3.5 shrink-0 text-muted-foreground"
              />
            )
          }
          labelRef={labelRef}
          status={
            <>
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
            </>
          }
        >
          <ShimmerLabel active={entry.title === undefined && titlePending}>
            {label}
          </ShimmerLabel>
        </ChatHistoryButton>
        <TooltipContent side="right" align="center">
          {label}
        </TooltipContent>
      </Tooltip>
    </ThreadHistoryRow>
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
