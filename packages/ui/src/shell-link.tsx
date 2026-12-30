'use client';

import { useContext } from 'react';

import { parseShellRoute, pathOf } from '@overture-os/client';

import { AppLink, type AppLinkProps } from './app-platform';
import { isHeld } from './documents/leave-guard';
import { useBesideTab } from './lib/shell/beside-tab';
import { ShellActionsContext } from './lib/shell/shell-actions';
import { ShellServicesContext } from './lib/shell/shell-services';

/** The conversation a link leads to; undefined for any other address. */
function conversationOf(href: string): string | undefined {
  const route = parseShellRoute(pathOf(href));
  return route.kind === 'chat' ? route.threadId : undefined;
}

/**
 * The app's link that respects unsaved changes (KD-4): while nothing is held it navigates as a plain link, in the
 * same tick; otherwise it stops the navigation, asks MC-11, and goes only on "Leave without saving". Every link
 * visible next to an editor goes through it. Inside the beside conversation's tab a link to a conversation opens it in
 * that tab instead (feed-widgets design-beside.md, KD-5); a link to the conversation on screen leaves the tab as it is.
 * A caller's `onClick` that prevents the default keeps the link from navigating at all.
 */
export function ShellLink({ href, onNavigate, ...props }: AppLinkProps) {
  // A shell piece rendered on its own, outside the shell, has no unsaved changes to protect.
  const leaveGuard = useContext(ShellServicesContext)?.leaveGuard;
  const actions = useContext(ShellActionsContext);
  const beside = useBesideTab();

  const guardNavigate: AppLinkProps['onNavigate'] = (event) => {
    onNavigate?.(event);
    const conversation = beside === null ? undefined : conversationOf(href);
    if (beside !== null && conversation !== undefined) {
      event.preventDefault();
      beside.open(conversation);
      return;
    }
    if (
      leaveGuard === undefined ||
      actions === null ||
      !isHeld(leaveGuard.getState())
    )
      return;
    event.preventDefault();
    actions.leaveTo(href);
  };

  return <AppLink href={href} onNavigate={guardNavigate} {...props} />;
}
