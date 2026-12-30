'use client';

import { adminPath } from '@overture-os/client';
import { CAPTION, cn, ShellLink } from '@overture-os/ui';

/** "No servers yet" with the link to "MCP servers" inside its hint. */
export function NoServers({
  title,
  before,
  link,
  after,
}: {
  title: string;
  before: string;
  link: string;
  after?: string;
}) {
  return (
    <div className="flex flex-col items-center gap-1 py-12 text-center">
      <p className="text-ui font-medium text-foreground">{title}</p>
      <p className={cn(CAPTION, 'text-muted-foreground')}>
        {before}
        <ShellLink
          href={adminPath('servers')}
          className="underline underline-offset-2 hover:text-foreground"
        >
          {link}
        </ShellLink>
        {after}
      </p>
    </div>
  );
}
