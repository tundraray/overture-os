'use client';

import {
  useEffect,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from 'react';
import { flushSync } from 'react-dom';
import { useTranslations } from 'use-intl';
import {
  FileDownIcon,
  FileUpIcon,
  GitBranchIcon,
  LinkIcon,
  MoreHorizontalIcon,
  PencilIcon,
  PinIcon,
  PinOffIcon,
  SparklesIcon,
  Trash2Icon,
} from 'lucide-react';
import { MoveToSectionMenu, type RowPlace } from './move-to-section-menu';
import { Button } from './button';
import { ArchiveThreadItem, ChatHistoryActions } from './chat-sidebar';
import {
  MENU_ROW,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from './dropdown-menu';
import {
  THREAD_ROW_ATTRIBUTE,
  THREAD_LINK_SELECTOR,
  THREAD_ACTIONS_ATTRIBUTE,
} from './history-focus';
import { SidebarMenuItem, SidebarMenuAction } from './sidebar-menu';
import { ThreadTitleField } from './thread-title-field';
import { Tooltip, TooltipContent, TooltipTrigger } from './tooltip';
import { cn } from './utils';

type Action = () => void;
type FocusTarget = () => HTMLElement | null | false;
type TakeFocus = (target?: FocusTarget) => void;

type ThreadHistoryRowProps = {
  threadId: string;
  title: string;
  isActive: boolean;
  place: RowPlace;
  children: ReactNode;
  className?: string;
  onRename: (title: string) => void;
  onUpdateTitle?: Action;
  onFork?: Action;
  forkFocus?: FocusTarget;
  onArchive?: Action;
  onCopyLink?: Action;
  onExport?: Action;
  onRequestDelete: Action;
  beforeRename?: (
    takeFocus: TakeFocus,
    opener: RefObject<HTMLButtonElement | null>,
  ) => ReactNode;
  afterFork?: ReactNode;
};

export function ThreadHistoryRow({
  threadId,
  title,
  isActive,
  place,
  children,
  className,
  onRename,
  onUpdateTitle,
  onFork,
  forkFocus,
  onArchive,
  onCopyLink,
  onExport,
  onRequestDelete,
  beforeRename,
  afterFork,
}: ThreadHistoryRowProps) {
  const t = useTranslations('shell.thread');
  const [editing, setEditing] = useState(false);
  const row = useRef<HTMLLIElement>(null);
  const opener = useRef<HTMLButtonElement>(null);
  const focusAfterEdit = useRef(false);
  const [menuFocus, setMenuFocus] = useState<FocusTarget | boolean>(true);

  useEffect(() => {
    if (editing || !focusAfterEdit.current) return;
    focusAfterEdit.current = false;
    row.current?.querySelector<HTMLElement>(THREAD_LINK_SELECTOR)?.focus();
  }, [editing]);

  function finishEdit() {
    focusAfterEdit.current = true;
    setEditing(false);
  }

  // Set the closing focus before a pick removes the menu and its trigger.
  function takeFocus(target?: FocusTarget) {
    flushSync(() => setMenuFocus(() => target ?? false));
  }

  return (
    <SidebarMenuItem
      ref={row}
      {...{ [THREAD_ROW_ATTRIBUTE]: threadId }}
      className={className}
    >
      {editing ? (
        <ThreadTitleField
          label={t('titleLabel')}
          initialTitle={title}
          onSave={(value) => {
            onRename(value);
            finishEdit();
          }}
          onCancel={finishEdit}
        />
      ) : (
        <>
          {children}
          <DropdownMenu onOpenChange={(open) => open && setMenuFocus(true)}>
            <ChatHistoryActions
              ref={opener}
              title={title}
              isActive={isActive}
              {...{ [THREAD_ACTIONS_ATTRIBUTE]: '' }}
            />
            <DropdownMenuContent
              align="end"
              finalFocus={menuFocus}
              className="w-auto min-w-45"
            >
              {beforeRename?.(takeFocus, opener)}
              <DropdownMenuItem
                className={MENU_ROW}
                onClick={() => {
                  takeFocus();
                  setEditing(true);
                }}
              >
                <PencilIcon aria-hidden />
                {t('rename')}
              </DropdownMenuItem>
              {onUpdateTitle && (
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
                {t(place.pinned ? 'unpin' : 'pin')}
              </DropdownMenuItem>
              <MoveToSectionMenu
                place={place}
                onNewSection={() => {
                  takeFocus();
                  place.onNewSection();
                }}
              />
              {onFork && (
                <DropdownMenuItem
                  className={MENU_ROW}
                  onClick={() => {
                    takeFocus(forkFocus);
                    onFork();
                  }}
                >
                  <GitBranchIcon aria-hidden />
                  {t('fork')}
                </DropdownMenuItem>
              )}
              {afterFork}
              {onCopyLink && <CopyThreadLinkItem onClick={onCopyLink} />}
              {onExport && <ExportThreadItem onClick={onExport} />}
              <DropdownMenuSeparator />
              {onArchive && (
                <ArchiveThreadItem
                  onClick={() => {
                    takeFocus();
                    onArchive();
                  }}
                />
              )}
              <DeleteThreadItem onClick={onRequestDelete} />
            </DropdownMenuContent>
          </DropdownMenu>
        </>
      )}
    </SidebarMenuItem>
  );
}

function CopyThreadLinkItem({ onClick }: { onClick: Action }) {
  const t = useTranslations('shell.link');
  return (
    <DropdownMenuItem className={MENU_ROW} onClick={onClick}>
      <LinkIcon aria-hidden />
      {t('copy')}
    </DropdownMenuItem>
  );
}

function ExportThreadItem({ onClick }: { onClick: Action }) {
  const t = useTranslations('shell.export');
  return (
    <DropdownMenuItem className={MENU_ROW} onClick={onClick}>
      <FileDownIcon aria-hidden />
      {t('action')}
    </DropdownMenuItem>
  );
}

function DeleteThreadItem({ onClick }: { onClick: Action }) {
  const t = useTranslations('shell.thread');
  return (
    <DropdownMenuItem
      variant="destructive"
      onClick={onClick}
      className={cn(
        MENU_ROW,
        'data-highlighted:bg-destructive data-highlighted:text-destructive-foreground data-highlighted:*:[svg]:text-destructive-foreground',
      )}
    >
      <Trash2Icon aria-hidden />
      {t('delete')}
    </DropdownMenuItem>
  );
}

export function ArchiveMenu({
  title,
  onExport,
  onCopyLink,
  onRequestDelete,
}: {
  title: string | null;
  onExport: Action;
  onCopyLink: Action;
  onRequestDelete: (opener: HTMLButtonElement | null) => void;
}) {
  const t = useTranslations('shell');
  const opener = useRef<HTMLButtonElement>(null);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        ref={opener}
        render={
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={t('archive.actions', {
              title: title ?? t('thread.untitled'),
            })}
            className="data-popup-open:bg-state-active"
          />
        }
      >
        <MoreHorizontalIcon aria-hidden />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-auto min-w-45">
        <ExportThreadItem onClick={onExport} />
        <CopyThreadLinkItem onClick={onCopyLink} />
        <DropdownMenuSeparator />
        <DeleteThreadItem onClick={() => onRequestDelete(opener.current)} />
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export function ImportThreadAction({ onClick }: { onClick: Action }) {
  const t = useTranslations('shell.import');
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <SidebarMenuAction aria-label={t('action')} onClick={onClick} />
        }
      >
        <FileUpIcon aria-hidden />
      </TooltipTrigger>
      <TooltipContent>{t('action')}</TooltipContent>
    </Tooltip>
  );
}
