'use client';

import {
  ArchiveIcon,
  FileUpIcon,
  GitBranchIcon,
  MoreHorizontalIcon,
  RotateCwIcon,
  SquarePenIcon,
  type LucideIcon,
} from 'lucide-react';
import { useId, type ComponentProps, type ReactNode, type Ref } from 'react';
import { useTranslations } from 'use-intl';

import { Button } from './button';
import { DropdownMenuItem, DropdownMenuTrigger } from './dropdown-menu';
import { THREAD_LINK_ATTRIBUTE } from './history-focus';
import {
  SidebarContent,
  SidebarGroup,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuAction,
  SidebarMenuButton,
  SidebarMenuItem,
} from './sidebar-menu';
import { cn } from './utils';

export function ChatSidebar({
  newChat,
  shortcut,
  action,
  navigation,
  children,
  ...history
}: ComponentProps<'nav'> & {
  newChat: ComponentProps<'button'> & { 'data-tour'?: string };
  shortcut?: string;
  action?: ReactNode;
  navigation?: ReactNode;
}) {
  return (
    <>
      <SidebarHeader className="gap-1 max-md:pt-[max(0.5rem,env(safe-area-inset-top))]">
        <SidebarMenu>
          <SidebarMenuItem>
            <SidebarMenuButton data-new-chat="" {...newChat}>
              <SquarePenIcon aria-hidden className="text-subtle-foreground" />
              <span>{newChat.children}</span>
              {shortcut && (
                <span
                  aria-hidden
                  className="text-subtle-foreground ml-auto text-caption"
                >
                  {shortcut}
                </span>
              )}
            </SidebarMenuButton>
            {action}
          </SidebarMenuItem>
          {navigation}
        </SidebarMenu>
      </SidebarHeader>
      <SidebarContent>
        <nav className="flex min-h-0 flex-1 flex-col" {...history}>
          {children}
        </nav>
      </SidebarContent>
    </>
  );
}

export function ChatHistoryGroup({
  heading,
  decoration,
  emptyLabel,
  className,
  children,
  ...props
}: ComponentProps<'div'> & {
  heading: string | ((id: string) => ReactNode);
  decoration?: ReactNode;
  emptyLabel: string;
  children: ReactNode[];
}) {
  const id = useId();
  return (
    <SidebarGroup
      {...props}
      className={cn('group/section gap-1 pt-3 pb-0 first:pt-2', className)}
    >
      {decoration}
      {typeof heading === 'function' ? (
        heading(id)
      ) : (
        <SidebarGroupLabel id={id} render={<h2 />}>
          <span className="truncate">{heading}</span>
        </SidebarGroupLabel>
      )}
      {children.length === 0 ? (
        <p className="flex h-(--sidebar-row) items-center px-2 text-caption text-subtle-foreground">
          {emptyLabel}
        </p>
      ) : (
        <SidebarMenu aria-labelledby={id}>{children}</SidebarMenu>
      )}
    </SidebarGroup>
  );
}

export function ChatHistoryButton({
  isActive,
  leading,
  origin,
  labelRef,
  afterLabel,
  children,
  status,
  ...props
}: ComponentProps<typeof SidebarMenuButton> & {
  leading?: ReactNode;
  origin?: 'fork' | 'import' | null;
  labelRef?: Ref<HTMLSpanElement>;
  afterLabel?: ReactNode;
  status?: ReactNode;
}) {
  const t = useTranslations('shell.thread');
  const Icon = origin === 'fork' ? GitBranchIcon : FileUpIcon;
  return (
    <SidebarMenuButton
      isActive={isActive}
      {...{ [THREAD_LINK_ATTRIBUTE]: '' }}
      aria-current={isActive ? 'page' : undefined}
      {...props}
    >
      {leading ??
        (origin && <Icon aria-hidden className="text-muted-foreground" />)}
      <span className="flex min-w-0 flex-1 items-center gap-1.5">
        <span ref={labelRef} className="min-w-0 truncate">
          {children}
        </span>
        {afterLabel}
      </span>
      {origin && (
        <span className="sr-only">
          {t(origin === 'fork' ? 'forkMark' : 'importedMark')}
        </span>
      )}
      {status}
    </SidebarMenuButton>
  );
}

export function ChatHistoryEmpty({
  title,
  hint,
}: {
  title: string;
  hint: string;
}) {
  return (
    <div className="px-4 py-2 text-caption">
      <p className="text-sidebar-foreground">{title}</p>
      <p className="text-muted-foreground">{hint}</p>
    </div>
  );
}

export function ChatHistoryError({
  message,
  retry,
  onRetry,
}: {
  message: string;
  retry: string;
  onRetry: ComponentProps<'button'>['onClick'];
}) {
  return (
    <div className="flex flex-col items-start gap-2 px-4 py-2 text-caption">
      <p role="alert">{message}</p>
      <Button data-list-retry="" variant="outline" size="sm" onClick={onRetry}>
        <RotateCwIcon aria-hidden />
        {retry}
      </Button>
    </div>
  );
}

/** A row under "New chat" that leads to a screen of the section "Chats". */
export function SidebarNavigation({
  Icon,
  label,
  isActive,
  ...props
}: ComponentProps<typeof SidebarMenuButton> & {
  Icon: LucideIcon;
  label: string;
}) {
  return (
    <SidebarMenuItem>
      <SidebarMenuButton
        isActive={isActive}
        aria-current={isActive ? 'page' : undefined}
        {...props}
      >
        <Icon aria-hidden className="text-subtle-foreground" />
        <span>{label}</span>
      </SidebarMenuButton>
    </SidebarMenuItem>
  );
}

export function ChatHistoryActions({
  ref,
  title,
  isActive,
  ...props
}: {
  ref?: Ref<HTMLButtonElement>;
  title: string;
  isActive: boolean;
}) {
  const t = useTranslations('shell.thread');
  return (
    <DropdownMenuTrigger
      ref={ref}
      render={
        <SidebarMenuAction
          {...props}
          showOnHover
          aria-label={t('actions', { title })}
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
  );
}

export function ArchiveThreadItem({ onClick }: { onClick: () => void }) {
  const t = useTranslations('shell.thread');
  return (
    <DropdownMenuItem className="touch:min-h-10" onClick={onClick}>
      <ArchiveIcon aria-hidden />
      {t('archive')}
    </DropdownMenuItem>
  );
}
