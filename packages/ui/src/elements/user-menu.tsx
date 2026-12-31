'use client';

import { Avatar } from '@base-ui/react/avatar';
import { LogOutIcon } from 'lucide-react';
import type { ReactNode } from 'react';
import { useTranslations } from 'use-intl';

import type { CurrentUser } from '@overture-os/contracts';

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from './dropdown-menu';
import { Skeleton } from './skeleton';
import { Tooltip, TooltipContent, TooltipTrigger } from './tooltip';

/** Focus returns to this button when the shell dismisses a notification offer. */
export const USER_MENU_ATTRIBUTE = 'data-shell-user-menu';

/** The name, or the email up to «@» when the name is empty (`CurrentUser` carries no login). */
function displayName(user: CurrentUser): string {
  const name = user.name.trim();
  return name === '' ? (user.email.split('@')[0] ?? user.email) : name;
}

/** Avatar letters: the first letters of the first two words, upper-cased. */
function initialsOf(name: string): string {
  return name
    .split(/\s+/)
    .filter((word) => word !== '')
    .slice(0, 2)
    .map((word) => word[0])
    .join('')
    .toUpperCase();
}

export function RailUserMenu({
  user,
  triggerClassName,
  toConnect = 0,
  details,
  children,
  onSignOut,
}: {
  user: CurrentUser | null;
  triggerClassName: string;
  toConnect?: number;
  details?: ReactNode;
  children?: ReactNode;
  onSignOut: () => void;
}) {
  const t = useTranslations('shell.userMenu');
  const name = user === null ? null : displayName(user);

  const label = t('label', {
    named: name === null ? 'no' : 'yes',
    name: name ?? '',
    toConnect,
  });

  return (
    <DropdownMenu>
      <Tooltip>
        <TooltipTrigger
          delay={300}
          render={
            <DropdownMenuTrigger
              {...{ [USER_MENU_ATTRIBUTE]: '' }}
              aria-label={label}
              className={triggerClassName}
            />
          }
        >
          <Avatar.Root
            data-slot="avatar"
            aria-hidden
            className="relative flex size-6 shrink-0 rounded-full select-none"
          >
            <Avatar.Fallback
              data-slot="avatar-fallback"
              className="flex size-full items-center justify-center rounded-full bg-muted text-micro font-medium text-muted-foreground"
            >
              {name === null ? '' : initialsOf(name)}
            </Avatar.Fallback>
            {toConnect > 0 && (
              <span className="absolute top-0 right-0 size-1.5 rounded-full bg-warning" />
            )}
          </Avatar.Root>
        </TooltipTrigger>
        {name !== null && (
          <TooltipContent side="right" sideOffset={8}>
            {name}
          </TooltipContent>
        )}
      </Tooltip>
      <DropdownMenuContent
        side="right"
        align="end"
        sideOffset={12}
        className="w-auto min-w-55"
      >
        <div className="px-1.5 py-1">
          {user === null ? (
            <div aria-hidden className="flex flex-col gap-1.5 py-0.5">
              <Skeleton className="h-3.5 w-28" />
              <Skeleton className="h-3 w-36" />
            </div>
          ) : (
            <>
              <p className="truncate text-ui font-medium">{name}</p>
              <p className="truncate text-caption text-muted-foreground">
                {user.email}
              </p>
            </>
          )}
          {details}
        </div>
        <DropdownMenuSeparator />
        {children}
        <DropdownMenuItem onClick={onSignOut}>
          <LogOutIcon aria-hidden />
          {t('signOut')}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
