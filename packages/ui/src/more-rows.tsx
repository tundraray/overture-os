'use client';

import { MoreHorizontal } from 'lucide-react';
import type { ReactNode } from 'react';
import { useTranslations } from 'use-intl';

import {
  CollapsibleContent,
  CollapsibleRoot,
  CollapsibleTrigger,
} from './collapsible-root';

/** The last row of a list: «N more», which opens the rest of the list's rows in place under itself. */
export function MoreRows({
  count,
  children,
}: {
  count: number;
  /** The rows under «N more», each an `li`. */
  children: ReactNode;
}) {
  const t = useTranslations('agents.tasks');
  return (
    <li className="min-w-0">
      <CollapsibleRoot>
        <CollapsibleTrigger className="focus-inset text-muted-foreground hover:text-foreground flex min-h-7 items-center gap-2 rounded-md px-1 text-ui touch:min-h-10">
          <MoreHorizontal aria-hidden className="size-4 shrink-0" />
          <span>{t('more', { count })}</span>
        </CollapsibleTrigger>
        <CollapsibleContent>
          <ul className="flex min-w-0 flex-col">{children}</ul>
        </CollapsibleContent>
      </CollapsibleRoot>
    </li>
  );
}
