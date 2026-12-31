'use client';

import { ChevronRightIcon } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useId, type ReactNode } from 'react';

import type { LevelTool } from '@overture-os/contracts';
import { Button, CAPTION, cn } from '@overture-os/ui';

export type ToolGroup = 'changes' | 'reads';

export const TOOL_GROUPS: readonly ToolGroup[] = ['changes', 'reads'];

/** Which groups are open; the tab keeps it while the page is open, so a group stays as it was left. */
export type OpenGroups = Readonly<Record<ToolGroup, boolean>>;

/** "Change" open, "Read" closed when the groups are shown for the first time. */
export const FIRST_OPEN_GROUPS: OpenGroups = { changes: true, reads: false };

/** The accessible name of a group, a key of `admin.levels.group`. */
export const TOGGLE_NAME = {
  changes: 'toggleChanges',
  reads: 'toggleReads',
} as const satisfies Record<ToolGroup, string>;

export const groupOf = (tool: Pick<LevelTool, 'readOnly'>): ToolGroup =>
  tool.readOnly ? 'reads' : 'changes';

export const titleOf = (tool: Pick<LevelTool, 'title' | 'name'>): string =>
  tool.title ?? tool.name;

/** By the title and the technical name, case-insensitive. */
export const matchesTool = (
  tool: Pick<LevelTool, 'title' | 'name'>,
  query: string,
): boolean => {
  const needle = query.trim().toLocaleLowerCase();
  return (
    titleOf(tool).toLocaleLowerCase().includes(needle) ||
    tool.name.toLocaleLowerCase().includes(needle)
  );
};

type ToolGroupBlockProps = {
  server: string;
  group: ToolGroup;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The group's checkbox, where the group has one. */
  head?: ReactNode;
  title: string;
  /** The count after the title; `null` when there is nothing to say. */
  summary: string | null;
  children: ReactNode;
};

/** A group of tools: the chevron, the group's checkbox if any, the title and its count, and the tools when open. */
export function ToolGroupBlock({
  server,
  group,
  open,
  onOpenChange,
  head,
  title,
  summary,
  children,
}: ToolGroupBlockProps) {
  const t = useTranslations('admin.levels.group');
  const listId = useId();
  return (
    <div className="flex min-w-0 flex-col">
      <div className="flex min-h-8 items-center gap-2">
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          aria-expanded={open}
          aria-controls={listId}
          aria-label={t(TOGGLE_NAME[group], { server })}
          onClick={() => onOpenChange(!open)}
        >
          <ChevronRightIcon
            aria-hidden
            className={cn(
              'size-3.5 transition-transform duration-150',
              open && 'rotate-90',
            )}
          />
        </Button>
        {head}
        <span className="text-ui font-medium">{title}</span>
        {summary !== null && (
          <span className={cn(CAPTION, 'text-muted-foreground')}>
            {summary}
          </span>
        )}
      </div>
      {open && (
        <div id={listId} className="flex min-w-0 flex-col pl-9">
          {children}
        </div>
      )}
    </div>
  );
}
