'use client';

import { threadPath } from '@overture-os/contracts';
import { useRef, useState } from 'react';
import {
  Columns2Icon,
  BellOffIcon,
  CheckIcon,
  MailIcon,
  MailOpenIcon,
  SquareCheckIcon,
  SquareMinusIcon,
} from 'lucide-react';
import { useTranslations } from 'use-intl';
import type { ConversationState } from '@overture-os/contracts';
import {
  cliNameOf,
  type ThreadListEntry,
  type Mark,
  type MarkItems,
} from '@overture-os/client';
import { CLI_ICON } from '../../../composer-records';
import { useLogger } from '../../../app-platform';
import { focusShellTarget, shellTargetElement } from '../../../focus';
import { useCopyThreadLink } from '../../../lib/shell/use-copy-thread-link';
import { useExportThread } from '../../../lib/shell/use-export-thread';
import { ShellLink } from '../../../shell-link';
import { useSidebar } from '../../../sidebar';
import { PROJECT_ICON } from '../../../project-icon';
import { useProjectName } from '../../../lib/shell/use-project-name';
import { isFinePointer } from '../../../use-media-query';
import { selectedPillElement } from '../../../workspace-panel';
import { cn } from '../../../utils';
import { ChatHistoryButton } from '../../../chat-sidebar';
import { ThreadHistoryRow } from '../../../thread-history-row';
import { THREAD_LINK_ATTRIBUTE } from '../../../history-focus';
import {
  DropdownMenuItem,
  DropdownMenuSeparator,
  MENU_ROW,
} from '../../../dropdown-menu';
import { Tooltip, TooltipContent, TooltipTrigger } from '../../../tooltip';
import { ConversationStateGlyph } from '../../../conversation-state';
import {
  isSilent,
  ThreadNotificationsMenu,
  type RowNotifications,
} from '../notifications/thread-notifications-menu';
import type { RowPlace } from '../../../move-to-section-menu';
import type { RowSelection } from '../../../history-selection';

const TOOLTIP_DELAY_MS = 500;

export type ThreadHistoryItemProps = {
  entry: ThreadListEntry;
  /** The state mark the row shows (IM-09): the list hides "new answer" and "failed" of a conversation on screen. */
  state: ConversationState | null;
  /** The thread open in the main area: the `--state-active` fill and `aria-current="page"`. */
  isActive: boolean;
  /** The title is still awaited (reply running or title poll pending): "New chat" shimmers. */
  titlePending?: boolean;
  /** A trimmed, non-empty, changed title from SB-08; failures are reported and rolled back by the list adapter. */
  onRename: (title: string) => void;
  /** "Delete" in the «⋯» menu: the list opens DLG-01 for this thread. */
  onRequestDelete: () => void;
  /** "Fork chat" in the «⋯» menu (create-and-test FK-01): the list forks the thread and opens the fork. */
  onFork: () => void;
  /** "Open beside" in the «⋯» menu; `opener` is the menu's button. */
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
  const logger = useLogger();
  const t = useTranslations('shell.thread');
  const tProjects = useTranslations('projects');
  const remoteId = entry.remoteId;
  const projectName = useProjectName(entry.projectId);
  const cliName = entry.executor === null ? null : cliNameOf(entry.executor);
  const { isMobile, setOpenMobile } = useSidebar();
  const copyLink = useCopyThreadLink();
  const exportThread = useExportThread();
  const labelRef = useRef<HTMLSpanElement>(null);
  const [tooltipOpen, setTooltipOpen] = useState(false);
  const label = entry.title ?? t('untitled');
  const silent = isSilent(entry.notificationLevel, notifications.defaultLevel);
  const isTruncated = (): boolean => {
    const element = labelRef.current;
    return element !== null && element.scrollWidth > element.clientWidth;
  };

  return (
    <ThreadHistoryRow
      threadId={entry.id}
      title={label}
      isActive={isActive}
      className={cn(dragged && 'opacity-50')}
      place={place}
      onRename={onRename}
      onUpdateTitle={
        remoteId && !entry.titleSetByHand ? onUpdateTitle : undefined
      }
      onFork={entry.forkable ? onFork : undefined}
      forkFocus={() => shellTargetElement('composer')}
      onArchive={remoteId ? onArchive : undefined}
      onCopyLink={remoteId ? () => void copyLink(remoteId) : undefined}
      onExport={
        remoteId ? () => void exportThread(remoteId, entry.title) : undefined
      }
      onRequestDelete={onRequestDelete}
      beforeRename={(takeFocus, actionsRef) =>
        !isActive &&
        remoteId !== undefined && (
          <>
            <DropdownMenuItem
              className={MENU_ROW}
              onClick={() => {
                takeFocus(() => selectedPillElement() ?? false);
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
        onOpenChange={(open) =>
          setTooltipOpen(
            open && (projectName !== null || cliName !== null || isTruncated()),
          )
        }
      >
        <ChatHistoryButton
          {...{
            [THREAD_LINK_ATTRIBUTE]: remoteId === undefined ? undefined : '',
          }}
          isActive={isActive}
          onClick={(event) => {
            if (event.ctrlKey || event.metaKey || event.shiftKey) {
              event.preventDefault();
              selection.onSelect(event.shiftKey ? 'range' : 'toggle');
            } else if (isMobile) {
              setOpenMobile(false);
              focusShellTarget('page-title', logger);
            } else if (event.detail !== 0)
              focusShellTarget(
                isFinePointer() ? 'composer' : 'page-title',
                logger,
              );
          }}
          onMouseDown={(event) => {
            if (event.shiftKey) event.preventDefault();
          }}
          // The Checked row (SB-06) keeps its fill under the pointer and over the open conversation's fill.
          className={cn(
            selection.selected &&
              'bg-state-checked hover:bg-state-checked data-active:bg-state-checked data-active:hover:bg-state-checked',
          )}
          render={
            <TooltipTrigger
              delay={TOOLTIP_DELAY_MS}
              render={
                remoteId === undefined ? (
                  <div />
                ) : (
                  <ShellLink href={threadPath(remoteId)} />
                )
              }
            />
          }
          origin={entry.origin}
          leading={
            selection.selected ? (
              <CheckIcon aria-hidden className="text-foreground" />
            ) : cliName !== null ? (
              <CLI_ICON
                aria-hidden
                className="text-muted-foreground size-3.5"
              />
            ) : undefined
          }
          afterLabel={
            <>
              {entry.projectId !== null && (
                <PROJECT_ICON
                  aria-hidden
                  className="size-3.5 shrink-0 text-muted-foreground"
                />
              )}
              {silent && (
                <BellOffIcon
                  aria-hidden
                  className="size-3.5 shrink-0 text-muted-foreground"
                />
              )}
            </>
          }
          labelRef={labelRef}
          status={
            <>
              {cliName !== null && <span className="sr-only">{cliName}</span>}
              {projectName !== null && (
                <span className="sr-only">
                  {tProjects('chatMark', { name: projectName })}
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
            </>
          }
        >
          <span
            className={cn(
              entry.title === undefined && titlePending && 'shimmer',
            )}
          >
            {label}
          </span>
        </ChatHistoryButton>
        <TooltipContent
          side="right"
          align="center"
          className="flex-col items-start gap-0"
        >
          <span>{label}</span>
          {cliName !== null && <span>{cliName}</span>}
          {projectName !== null && (
            <span>{tProjects('ofChat', { name: projectName })}</span>
          )}
        </TooltipContent>
      </Tooltip>
    </ThreadHistoryRow>
  );
}
