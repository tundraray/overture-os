'use client';

import { useContext, type ComponentProps } from 'react';
import Link from 'next/link';
import { parseShellRoute } from '@/lib/shell-route';
import { useBesideTab } from '@/lib/shell/beside-tab';
import { isHeld } from '@/lib/shell/leave-guard';
import { ShellActionsContext } from '@/lib/shell/shell-actions';
import { ShellServicesContext } from '@/lib/shell/shell-services';

type ShellLinkProps = Omit<ComponentProps<typeof Link>, 'href'> & {
  href: string;
};

/** The conversation a link leads to; undefined for any other address. */
function conversationOf(href: string): string | undefined {
  const route = parseShellRoute(href.split(/[?#]/)[0] ?? href);
  return route.kind === 'chat' ? route.threadId : undefined;
}

/**
 * `next/link` that respects unsaved changes (KD-4): while nothing is held it navigates as a plain link, in the
 * same tick; otherwise it stops the navigation, asks MC-11, and goes only on "Leave without saving". Every link
 * visible next to an editor goes through it. Inside the beside conversation's tab a link to a conversation opens it in
 * that tab instead (feed-widgets design-beside.md, KD-5); a link to the conversation on screen leaves the tab as it is.
 * A caller's `onClick` that prevents the default keeps the link from navigating at all.
 */
export function ShellLink({ href, onNavigate, ...props }: ShellLinkProps) {
  // A shell piece rendered on its own, outside the shell, has no unsaved changes to protect.
  const leaveGuard = useContext(ShellServicesContext)?.leaveGuard;
  const actions = useContext(ShellActionsContext);
  const beside = useBesideTab();

  const guardNavigate: ShellLinkProps['onNavigate'] = (event) => {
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

  return <Link href={href} onNavigate={guardNavigate} {...props} />;
}
