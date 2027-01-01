'use client';

import type { ReactNode } from 'react';

import { adminPath } from '@overture-os/client';
import { CAPTION, cn, ShellLink } from '@overture-os/ui';

/** The `<link>` of a "no servers yet" hint: it leads to "MCP servers". */
export const serversLink = (chunks: ReactNode) => (
  <ShellLink
    href={adminPath('servers')}
    className="underline underline-offset-2 hover:text-foreground"
  >
    {chunks}
  </ShellLink>
);

/** "No servers yet" with the link to "MCP servers" inside its hint. */
export function NoServers({ title, hint }: { title: string; hint: ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-1 py-12 text-center">
      <p className="text-ui font-medium text-foreground">{title}</p>
      <p className={cn(CAPTION, 'text-muted-foreground')}>{hint}</p>
    </div>
  );
}
