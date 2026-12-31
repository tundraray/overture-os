'use client';

import { useTranslations } from 'next-intl';
import { useId, useRef, useState, type ReactNode, type Ref } from 'react';

import type {
  LevelTool,
  McpServerStatus,
  UserLevel,
} from '@overture-os/contracts';
import {
  CAPTION,
  cn,
  foldForMatch,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@overture-os/ui';

import { ClearableSearch } from '@/components/clearable-search';

import {
  FilterRadios,
  LevelSelect,
  LevelTotal,
  ServerName,
  ToolsToggle,
  type LevelFilter,
} from './level-select';
import { LEVEL_HEAD, type LevelTableClasses } from './level-table';
import { NoMatchesRow } from './no-matches-row';
import { SaveBar, saveOnShortcut } from './save-bar';
import { FIRST_OPEN_GROUPS, type OpenGroups } from './tool-group';
import type { PickerSlot } from './tool-picker';
import type { LevelDraft, LevelValue } from './use-level-draft';

type LevelServer = {
  server: string;
  status: McpServerStatus;
  tools: readonly LevelTool[] | null;
};

type ServerLevelTableProps<S extends LevelServer, L extends UserLevel, M> = {
  tableRef?: Ref<HTMLTableElement>;
  caption: string;
  servers: readonly S[];
  draft: LevelDraft<L, M>;
  table: LevelTableClasses;
  /** The width classes of the columns that differ. */
  widths: { server?: string; total: string };
  /** The level column: its head and the choice in each row. */
  level: {
    header: string;
    labelOf: (server: string) => string;
    variant: 'role' | 'personal';
    levels: readonly L[];
  };
  /** "Total" of a row; `null` — nothing. */
  gives: (
    server: S,
    value: LevelValue<L, M>,
  ) => { n: number; total: number } | null;
  /** Whether the row stays under the "With access" filter. */
  granted: (server: S, value: LevelValue<L, M>) => boolean;
  /** Where the access comes from; the column is there only when given. */
  from?: (server: S, value: LevelValue<L, M>) => ReactNode;
  /** Whether the row's tools can be opened. */
  canExpand: (server: S, value: LevelValue<L, M>) => boolean;
  /** The opened tools of a row. */
  picker: (server: S, value: LevelValue<L, M>, slot: PickerSlot) => ReactNode;
  onDiscard: () => void;
};

/**
 * The levels on every registered server: the filter, a row per server with its tools opened under it, and the save bar.
 * The draft and the opened rows belong to the page; the filter and the groups live while the tab is open.
 */
export function ServerLevelTable<
  S extends LevelServer,
  L extends UserLevel,
  M,
>({
  tableRef,
  caption,
  servers,
  draft,
  table,
  widths,
  level,
  gives,
  granted,
  from,
  canExpand,
  picker,
  onDiscard,
}: ServerLevelTableProps<S, L, M>) {
  const t = useTranslations('admin.levels');
  const pickerId = useId();
  const searchRef = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<LevelFilter>('all');

  const [openGroups, setOpenGroups] = useState<ReadonlyMap<string, OpenGroups>>(
    new Map(),
  );

  const saving = draft.status === 'saving';
  const colSpan = from === undefined ? 4 : 5;

  // "Selected" opens its row.
  const setLevel = (server: string, next: L): void => {
    draft.setLevel(server, next);
    if (next === 'pick') draft.setExpanded(server, true);
  };

  const needle = foldForMatch(query.trim());

  const visible = servers.filter(
    (server) =>
      foldForMatch(server.server).includes(needle) &&
      (filter === 'all' ||
        granted(server, draft.value(server.server)) ||
        draft.isChanged(server.server)),
  );

  return (
    <div
      className={cn(table.container, 'flex min-w-0 flex-col gap-3')}
      onKeyDown={(event) => saveOnShortcut(event, draft.submit)}
    >
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <ClearableSearch
          ref={searchRef}
          value={query}
          onChange={setQuery}
          label={t('searchServer')}
          disabled={saving}
          className="md:w-72"
        />
        <FilterRadios value={filter} onChange={setFilter} disabled={saving} />
        {visible.length < servers.length && (
          <span className={cn(CAPTION, 'text-muted-foreground md:ml-auto')}>
            {t('shown', { n: visible.length, total: servers.length })}
          </span>
        )}
      </div>
      <Table ref={tableRef} className={table.table}>
        <caption className="sr-only">{caption}</caption>
        <TableHeader className={table.header}>
          <TableRow className="h-8 hover:bg-transparent">
            <TableHead className={cn(LEVEL_HEAD, widths.server)}>
              {t('column.server')}
            </TableHead>
            <TableHead className={cn(LEVEL_HEAD, 'w-56')}>
              {level.header}
            </TableHead>
            <TableHead className={cn(LEVEL_HEAD, widths.total)}>
              {t('column.total')}
            </TableHead>
            {from !== undefined && (
              <TableHead className={LEVEL_HEAD}>{t('column.from')}</TableHead>
            )}
            <TableHead className={cn(LEVEL_HEAD, 'w-36')}>
              <span className="sr-only">{t('tools')}</span>
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody className={table.body}>
          {visible.length === 0 ? (
            <NoMatchesRow
              table={table}
              colSpan={colSpan}
              text={t('noMatches')}
              onReset={() => {
                setQuery('');
                setFilter('all');
              }}
            />
          ) : (
            visible.map((server) => {
              const name = server.server;
              const value = draft.value(name);
              const expandable = canExpand(server, value);
              const open = expandable && draft.isExpanded(name);
              const id = `${pickerId}-${name}`;
              return (
                <ServerRows
                  key={name}
                  name={name}
                  table={table}
                  colSpan={colSpan}
                  picker={
                    open
                      ? picker(server, value, {
                          server: name,
                          id,
                          openGroups: openGroups.get(name) ?? FIRST_OPEN_GROUPS,
                          onOpenGroupsChange: (next) =>
                            setOpenGroups((current) =>
                              new Map(current).set(name, next),
                            ),
                          disabled: saving,
                        })
                      : null
                  }
                >
                  <TableCell
                    className={cn(table.cell, table.line, 'whitespace-normal')}
                  >
                    <ServerName
                      name={name}
                      status={server.status}
                      changed={draft.isChanged(name)}
                    />
                  </TableCell>
                  <TableCell className={cn(table.cell, table.line)}>
                    <LevelSelect
                      label={level.labelOf(name)}
                      variant={level.variant}
                      levels={level.levels}
                      value={value.level}
                      onChange={(next) => setLevel(name, next)}
                      canPick={server.tools !== null}
                      disabled={saving}
                    />
                  </TableCell>
                  <TableCell className={table.cell}>
                    <LevelTotal gives={gives(server, value)} />
                  </TableCell>
                  {from !== undefined && (
                    <TableCell
                      className={cn(
                        table.cell,
                        table.line,
                        table.last,
                        'whitespace-normal',
                      )}
                    >
                      {from(server, value)}
                    </TableCell>
                  )}
                  <TableCell className={cn(table.cell, table.end)}>
                    {expandable && (
                      <ToolsToggle
                        server={name}
                        expanded={open}
                        controls={id}
                        onToggle={() => draft.setExpanded(name, !open)}
                      />
                    )}
                  </TableCell>
                </ServerRows>
              );
            })
          )}
        </TableBody>
      </Table>
      <SaveBar
        unit="servers"
        changedCount={draft.changedCount}
        status={draft.status}
        error={draft.error}
        onDiscard={() => {
          onDiscard();
          searchRef.current?.focus();
        }}
        onSave={draft.submit}
      />
    </div>
  );
}

/** The server's row and, when opened, the row of its tools; stacked while the columns do not fit. */
function ServerRows({
  name,
  table,
  colSpan,
  picker,
  children,
}: {
  name: string;
  table: LevelTableClasses;
  colSpan: number;
  picker: ReactNode;
  children: ReactNode;
}) {
  return (
    <>
      <TableRow
        data-server={name}
        className={cn(table.row, picker !== null && 'border-b-0')}
      >
        {children}
      </TableRow>
      {picker !== null && (
        <TableRow
          className={cn(table.pickerRow, 'border-border hover:bg-transparent')}
        >
          <TableCell
            colSpan={colSpan}
            className={cn(table.pickerCell, 'px-3 pb-3 whitespace-normal')}
          >
            {picker}
          </TableCell>
        </TableRow>
      )}
    </>
  );
}
