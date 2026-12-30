'use client';

import { threadPath } from '@overture-os/contracts';
import { useEffect, useRef, useState } from 'react';
import { BellOffIcon, CheckIcon } from 'lucide-react';
import { useTranslations } from 'use-intl';
import type { ConversationState } from '@overture-os/contracts';
import { cliNameOf } from '@overture-os/client';
import { CLI_ICON } from '../../../composer-records';
import { useLogger } from '../../../app-platform';
import { focusShellTarget } from '../../../focus';
import { ShellLink } from '../../../shell-link';
import { useSidebar } from '../../../sidebar';
import { SidebarMenuItem } from '../../../sidebar-menu';
import { PROJECT_ICON } from '../../../project-icon';
import { useProjectName } from '../../../lib/shell/use-project-name';
import { isFinePointer } from '../../../use-media-query';
import { cn } from '../../../utils';
import { ChatHistoryButton } from '../../../chat-sidebar';
import {
  THREAD_LINK_ATTRIBUTE,
  THREAD_LINK_SELECTOR,
  THREAD_ROW_ATTRIBUTE,
} from '../../../history-focus';
import { ThreadTitleField } from '../../../thread-title-field';
import { Tooltip, TooltipContent, TooltipTrigger } from '../../../tooltip';
import { ConversationStateGlyph } from '../../../conversation-state';
import { isSilent } from '../notifications/thread-notifications-menu';
import { ThreadRowMenu, type ThreadRowMenuProps } from './thread-row-menu';

const TOOLTIP_DELAY_MS = 500;

type ThreadHistoryItemProps = Omit<
  ThreadRowMenuProps,
  'label' | 'onStartRename'
> & {
  /** The state mark the row shows: the list hides "new answer" and "failed" of a conversation on screen. */
  state: ConversationState | null;
  /** The title is still awaited (reply running or title poll pending): "New chat" shimmers. */
  titlePending?: boolean;
  /** A trimmed, non-empty, changed title from the field; failures are reported and rolled back by the list adapter. */
  onRename: (title: string) => void;
  /** The row is being dragged onto a section: it fades to 50 %. */
  dragged?: boolean;
};

/** A conversation of the history: its link and «⋯», or the title field while it is renamed. */
export function ThreadHistoryItem({
  state,
  titlePending = false,
  onRename,
  dragged = false,
  ...menu
}: ThreadHistoryItemProps) {
  const { entry, isActive, notifications, selection } = menu;
  const t = useTranslations('shell.thread');
  const label = entry.title ?? t('untitled');
  const [editing, setEditing] = useState(false);
  const rowRef = useRef<HTMLLIElement>(null);
  const focusAfterEdit = useRef(false);

  useEffect(() => {
    if (editing || !focusAfterEdit.current) return;
    focusAfterEdit.current = false;
    rowRef.current?.querySelector<HTMLElement>(THREAD_LINK_SELECTOR)?.focus();
  }, [editing]);

  const finishEdit = (): void => {
    focusAfterEdit.current = true;
    setEditing(false);
  };

  return (
    <SidebarMenuItem
      ref={rowRef}
      {...{ [THREAD_ROW_ATTRIBUTE]: entry.id }}
      className={cn(dragged && 'opacity-50')}
    >
      {editing ? (
        <ThreadTitleField
          label={t('titleLabel')}
          initialTitle={label}
          onSave={(value) => {
            onRename(value);
            finishEdit();
          }}
          onCancel={finishEdit}
        />
      ) : (
        <>
          <ThreadRowLink
            entry={entry}
            label={label}
            state={state}
            isActive={isActive}
            titlePending={titlePending}
            silent={isSilent(
              entry.notificationLevel,
              notifications.defaultLevel,
            )}
            selection={selection}
          />
          <ThreadRowMenu
            {...menu}
            label={label}
            onStartRename={() => setEditing(true)}
          />
        </>
      )}
    </SidebarMenuItem>
  );
}

/** The row's link with its marks; a tooltip adds what the row cannot show in full. */
function ThreadRowLink({
  entry,
  label,
  state,
  isActive,
  titlePending,
  silent,
  selection,
}: Pick<ThreadRowMenuProps, 'entry' | 'label' | 'isActive' | 'selection'> & {
  state: ConversationState | null;
  titlePending: boolean;
  /** The conversation's notifications are off. */
  silent: boolean;
}) {
  const logger = useLogger();
  const t = useTranslations('shell.thread');
  const tProjects = useTranslations('projects');
  const { remoteId } = entry;
  const projectName = useProjectName(entry.projectId);
  const cliName = entry.executor === null ? null : cliNameOf(entry.executor);
  const { isMobile, setOpenMobile } = useSidebar();
  const labelRef = useRef<HTMLSpanElement>(null);
  const [tooltipOpen, setTooltipOpen] = useState(false);
  const isTruncated = (): boolean => {
    const element = labelRef.current;
    return element !== null && element.scrollWidth > element.clientWidth;
  };

  return (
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
        // A selected row keeps its fill under the pointer and over the open conversation's fill.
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
            <CLI_ICON aria-hidden className="text-muted-foreground size-3.5" />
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
          className={cn(entry.title === undefined && titlePending && 'shimmer')}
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
  );
}
