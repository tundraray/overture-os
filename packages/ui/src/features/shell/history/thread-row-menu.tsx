'use client';

import {
  Columns2Icon,
  GitBranchIcon,
  MailIcon,
  MailOpenIcon,
  PencilIcon,
  PinIcon,
  PinOffIcon,
  SparklesIcon,
  SquareCheckIcon,
  SquareMinusIcon,
} from 'lucide-react';
import { useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { useTranslations } from 'use-intl';

import type { Mark, MarkItems, ThreadListEntry } from '@overture-os/client';

import { ArchiveThreadItem, ChatHistoryActions } from '../../../chat-sidebar';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  MENU_ROW,
} from '../../../dropdown-menu';
import { shellTargetElement } from '../../../focus';
import { THREAD_ACTIONS_ATTRIBUTE } from '../../../history-focus';
import type { RowSelection } from '../../../history-selection';
import { useCopyThreadLink } from '../../../lib/shell/use-copy-thread-link';
import { useExportThread } from '../../../lib/shell/use-export-thread';
import {
  MoveToSectionMenu,
  type RowPlace,
} from '../../../move-to-section-menu';
import { useSidebar } from '../../../sidebar';
import {
  CopyThreadLinkItem,
  DeleteThreadItem,
  ExportThreadItem,
} from '../../../thread-menu-items';
import { selectedPillElement } from '../../../workspace-panel';
import {
  ThreadNotificationsMenu,
  type RowNotifications,
} from '../notifications/thread-notifications-menu';

type FocusTarget = () => HTMLElement | null | false;

export type ThreadRowMenuProps = {
  entry: ThreadListEntry;
  /** The title on screen: it names the «⋯» button. */
  label: string;
  /** The thread open in the main area: its menu has no "Open beside". */
  isActive: boolean;
  /** "Open beside"; `opener` is the menu's button. */
  onOpenBeside: (opener: HTMLElement | null) => void;
  onStartRename: () => void;
  /** "Update title": the list asks the server for a title from the last messages. */
  onUpdateTitle: () => void;
  place: RowPlace;
  /** "Fork chat": the list forks the thread and opens the fork. */
  onFork: () => void;
  /** The submenu "Notifications" and the mark ", notifications off". */
  notifications: RowNotifications;
  /** The mark items the menu offers; a pick does not open the conversation. */
  marks: MarkItems;
  onMark: (mark: Mark) => void;
  selection: RowSelection;
  /** "Archive": the list hides the row, moves focus and offers "Restore". */
  onArchive: () => void;
  /** "Delete": the list opens the confirmation for this thread. */
  onRequestDelete: () => void;
};

/** The «⋯» of a history row and its items. */
export function ThreadRowMenu({
  entry,
  label,
  isActive,
  onOpenBeside,
  onStartRename,
  onUpdateTitle,
  place,
  onFork,
  notifications,
  marks,
  onMark,
  selection,
  onArchive,
  onRequestDelete,
}: ThreadRowMenuProps) {
  const t = useTranslations('shell.thread');
  const { isMobile, setOpenMobile } = useSidebar();
  const copyLink = useCopyThreadLink();
  const exportThread = useExportThread();
  const opener = useRef<HTMLButtonElement>(null);
  const [menuFocus, setMenuFocus] = useState<FocusTarget | boolean>(true);
  const { remoteId } = entry;

  // Sets the closing focus before a pick removes the menu and its trigger; `false` leaves the focus to the pick.
  const takeFocus = (target: FocusTarget | false): void =>
    flushSync(() => setMenuFocus(() => target));

  return (
    <DropdownMenu onOpenChange={(open) => open && setMenuFocus(true)}>
      <ChatHistoryActions
        ref={opener}
        title={label}
        isActive={isActive}
        {...{ [THREAD_ACTIONS_ATTRIBUTE]: '' }}
      />
      <DropdownMenuContent
        align="end"
        finalFocus={menuFocus}
        className="w-auto min-w-45"
      >
        {!isActive && remoteId !== undefined && (
          <>
            <DropdownMenuItem
              className={MENU_ROW}
              onClick={() => {
                takeFocus(() => selectedPillElement() ?? false);
                if (isMobile) setOpenMobile(false);

                onOpenBeside(opener.current);
              }}
            >
              <Columns2Icon aria-hidden />
              {t('openBeside')}
            </DropdownMenuItem>
            <DropdownMenuSeparator />
          </>
        )}
        <DropdownMenuItem
          className={MENU_ROW}
          onClick={() => {
            takeFocus(false);
            onStartRename();
          }}
        >
          <PencilIcon aria-hidden />
          {t('rename')}
        </DropdownMenuItem>
        {remoteId !== undefined && !entry.titleSetByHand && (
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
          {place.pinned ? <PinOffIcon aria-hidden /> : <PinIcon aria-hidden />}
          {t(place.pinned ? 'unpin' : 'pin')}
        </DropdownMenuItem>
        <MoveToSectionMenu
          place={place}
          onNewSection={() => {
            takeFocus(false);
            place.onNewSection();
          }}
        />
        {entry.forkable && (
          <DropdownMenuItem
            className={MENU_ROW}
            onClick={() => {
              takeFocus(() => shellTargetElement('composer'));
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
          <DropdownMenuItem className={MENU_ROW} onClick={() => onMark('read')}>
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
        {remoteId !== undefined && (
          <>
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
            <CopyThreadLinkItem onClick={() => void copyLink(remoteId)} />
            <ExportThreadItem
              onClick={() => void exportThread(remoteId, entry.title)}
            />
          </>
        )}
        <DropdownMenuSeparator />
        {remoteId !== undefined && (
          <ArchiveThreadItem
            onClick={() => {
              takeFocus(false);
              onArchive();
            }}
          />
        )}
        <DeleteThreadItem onClick={onRequestDelete} />
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
