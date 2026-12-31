'use client';

import {
  ChevronRightIcon,
  CircleXIcon,
  LoaderCircleIcon,
  MoreHorizontalIcon,
  RotateCwIcon,
  type LucideIcon,
} from 'lucide-react';
import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { useTranslations } from 'use-intl';

import { AppLink, useLogger, type AppLogger } from './app-platform';
import { Button } from './button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from './dropdown-menu';
import { focusShellTarget } from './focus';
import { prefersReducedMotion } from './motion';
import { Skeleton } from './skeleton';
import { StateBadge } from './state-badge';
import {
  Table,
  TableBody,
  TableCaption,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from './table';
import type { PagedResource, ResourceStatus } from './use-resource';
import { cn } from './utils';

/** Matches `--duration-fast`, the collapse of a row that left. */
const LEAVE_MS = 150;

const SKELETON_WIDTHS = [
  'w-3/4',
  'w-1/2',
  'w-2/3',
  'w-5/6',
  'w-2/5',
  'w-3/5',
] as const;

/** A row's expand button is skipped: focus after a departure goes to the row's link or action. */
const FOCUSABLE = 'a[href], button:not(:disabled):not([data-row-expand])';

export type DataTableColumn = {
  header: string;
  /** `end` for numbers and money: right-aligned, tabular digits. */
  align?: 'start' | 'end';
  /**
   * A column of long text: it gives way to the others down to 160 px, and its cells truncate (the cell brings
   * its own `truncate` and `title`). The other columns keep the width of their content, so a narrow area scrolls
   * the table inside its block. By default only the first column shrinks.
   */
  shrinks?: boolean;
  /** A shrinking column that gives way down to 128 px below 640 px, where 160 px leaves no room for its neighbours. */
  narrow?: boolean;
};

export type DataTableAction = {
  label: string;
  onSelect: () => void;
  /** The action is in progress: its control shows a spinner and the row's actions are unavailable. */
  pending?: boolean;
  /** Unavailable while another action of the screen runs; in the «⋯» menu only this item is unavailable. */
  disabled?: boolean;
  /** With the «⋯» menu: a button in the row before the menu, not a menu item. */
  inline?: boolean;
};

export type DataTableRow = {
  /** Stable across reads: a row whose key disappears is the row that left. */
  key: string;
  /** The record's name: actions are named "{action}: {record}", nested rows start with "in {record}:". */
  name: string;
  /** One cell per column, in column order. */
  cells: readonly ReactNode[];
  /** Link row: the first cell links to the record, and the link covers the whole row. */
  href?: string;
  /** Link row: the record is open beside the table. */
  current?: boolean;
  /** The sign of the record's kind, in a round avatar before the first cell. */
  Icon?: LucideIcon;
  /** Row with actions: buttons or the «⋯» menu at the right end (`DataTableProps.actionsAs`). */
  actions?: readonly DataTableAction[];
  /** Expandable row: the first cell is the button that shows this text under the row. */
  text?: ReactNode;
  /** Parts of the record shown under it, always expanded. */
  nested?: readonly { key: string; cells: readonly ReactNode[] }[];
  /** The last action on the row failed: the text is shown under the row. */
  error?: ReactNode;
  /**
   * The line under the row: what an action ended with, such as a connection check, or a failure the record itself
   * carries, such as a task's last run that was refused.
   */
  result?: DataTableResult;
};

/**
 * The line under a row. `text` is the visible text (with `ok`, the time next to the badge); `announcement` is what
 * screen readers get instead: they hear it politely when the line appears or changes. A `standing_failure` was there
 * before the screen opened, so it is only read with its row; the screen announces one that appears later.
 */
export type DataTableResult =
  | { state: 'pending'; text: string; announcement: string }
  | { state: 'ok'; badge: string; text: string; announcement: string }
  | { state: 'failed'; text: string; announcement: string }
  | { state: 'standing_failure'; text: string; announcement: string };

export type DataTableEmpty = {
  Icon: LucideIcon;
  title: string;
  description?: string;
};

/** Partial: passed while the list has a next page. */
export type DataTableMore = {
  onLoadMore: () => void;
  loading: boolean;
  /** The next page failed: the text and "Retry" stand in place of "Show more". */
  error?: string;
};

export type DataTableState =
  | { status: 'loading' }
  | { status: 'error'; message: string; onRetry: () => void }
  | {
      status: 'ready';
      /** In the server's order; the table never sorts. */
      rows: readonly DataTableRow[];
      /** Left out by a table that always has a row. */
      empty?: DataTableEmpty;
      /** Set while a search or filter is applied: an empty result reads this line under the header. */
      noMatches?: string;
      more?: DataTableMore;
    };

type ReadyState = Extract<DataTableState, { status: 'ready' }>;

/**
 * A read as the table's state: the load error with "Retry", Loading until the data are there, then
 * `toReady(data)`. Without `toReady` — a placeholder that is replaced once the data arrive — it never reads ready.
 */
export function resourceTableState<T>(
  resource: { status: ResourceStatus; data: T | undefined; reload: () => void },
  loadFailedText: string,
  toReady?: (data: T) => Omit<ReadyState, 'status'>,
): DataTableState {
  if (resource.status === 'error') {
    return {
      status: 'error',
      message: loadFailedText,
      onRetry: resource.reload,
    };
  }
  if (
    resource.status === 'loading' ||
    resource.data === undefined ||
    toReady === undefined
  ) {
    return { status: 'loading' };
  }

  return { status: 'ready', ...toReady(resource.data) };
}

/** "Show more" of a paged list while it has a next page; `loadFailedText` stands when that page failed. */
export function resourceTableMore(
  list: Pick<
    PagedResource<unknown>,
    'nextCursor' | 'loadMore' | 'loadingMore' | 'loadMoreError'
  >,
  loadFailedText: string,
): DataTableMore | undefined {
  return list.nextCursor === null
    ? undefined
    : {
        onLoadMore: list.loadMore,
        loading: list.loadingMore,
        error: list.loadMoreError === undefined ? undefined : loadFailedText,
      };
}

type DataTableProps = {
  /** The table's name for screen readers (a hidden caption); Loading's `status` reads it too. */
  caption: string;
  /** May be empty only while loading, when the screen is not known yet. */
  columns: readonly DataTableColumn[];
  state: DataTableState;
  /** Up to two actions read as buttons; a screen that needs a «⋯» menu picks it instead. */
  actionsAs?: 'buttons' | 'menu';
  /**
   * The two-line variant while the table is narrower than 720 px, the room it has in a 768 px card: no header, the
   * first cell, then the others joined by « · » and the row's result. Plain and link rows only; the first cell of a link
   * row names the whole row, so the line under it is hidden from screen readers.
   */
  twoLines?: boolean;
};

type Leaving = { row: DataTableRow; afterKey: string | null };

/** Where focus goes when a row left: the next remaining row, else the previous one, else the page `h1`. */
type Departure = { nextKey: string | null; previousKey: string | null };

type Shown = {
  rows: readonly DataTableRow[];
  leaving: readonly Leaving[];
  departure: Departure | null;
};

/** Not ready: neither a departure from it nor to it is a row leaving. */
const NO_ROWS: readonly DataTableRow[] = [];

/** A cell with nothing to show: the two-line variant leaves it and its separator out. */
const isEmptyCell = (cell: ReactNode): boolean =>
  cell === '' || cell === null || cell === undefined || cell === false;

/** The rows of `before` missing from `after`, each placed after the nearest earlier row that stays. */
function rowsThatLeft(
  before: readonly DataTableRow[],
  after: readonly DataTableRow[],
): Leaving[] {
  const staying = new Set(after.map((row) => row.key));
  const left: Leaving[] = [];
  let afterKey: string | null = null;

  for (const row of before) {
    if (staying.has(row.key)) afterKey = row.key;
    else left.push({ row, afterKey });
  }

  return left;
}

function departureOf(
  before: readonly DataTableRow[],
  after: readonly DataTableRow[],
  first: Leaving,
): Departure {
  const staying = new Set(after.map((row) => row.key));
  const index = before.findIndex((row) => row.key === first.row.key);

  const nextKey =
    before.slice(index + 1).find((row) => staying.has(row.key))?.key ?? null;

  return { nextKey, previousKey: first.afterKey };
}

function nextShown(shown: Shown, rows: readonly DataTableRow[]): Shown {
  if (shown.rows === NO_ROWS || rows === NO_ROWS) {
    return { rows, leaving: [], departure: null };
  }

  const left = rowsThatLeft(shown.rows, rows);
  // A row that is back while it still collapses is shown once, as the row it is now.
  const back = new Set(rows.map((row) => row.key));

  const stillLeaving = shown.leaving.some((entry) => back.has(entry.row.key))
    ? shown.leaving.filter((entry) => !back.has(entry.row.key))
    : shown.leaving;

  if (left.length === 0) return { ...shown, rows, leaving: stillLeaving };

  const leaving = prefersReducedMotion() ? [] : [...stillLeaving, ...left];
  return { rows, leaving, departure: departureOf(shown.rows, rows, left[0]) };
}

/** The rows in display order, with the rows that are collapsing still in their places. */
function displayRows(shown: Shown): { row: DataTableRow; leaving: boolean }[] {
  const display = shown.rows.map((row) => ({ row, leaving: false }));

  for (const { row, afterKey } of shown.leaving) {
    const index =
      afterKey === null
        ? -1
        : display.findIndex((entry) => entry.row.key === afterKey);

    display.splice(index + 1, 0, { row, leaving: true });
  }

  return display;
}

/**
 * Focuses the first link or action of a record's row; `false` — the record has no row with one. Of the two variants of
 * the table only the visible one takes the focus.
 */
export function focusTableRow(root: HTMLElement, key: string): boolean {
  const rows = root.querySelectorAll<HTMLElement>(
    `[data-row-key="${CSS.escape(key)}"]:not([data-leaving])`,
  );

  return Array.from(rows).some((row) => {
    const target = row.querySelector<HTMLElement>(FOCUSABLE);
    target?.focus();
    return target !== null && document.activeElement === target;
  });
}

/**
 * First target of the next row, else of the previous one, else to the page `h1`.
 */
function moveFocusAfterDeparture(
  root: HTMLElement | null,
  { nextKey, previousKey }: Departure,
  logger: AppLogger,
): void {
  const active = document.activeElement;

  const lost =
    active === null ||
    active === document.body ||
    active.closest('[data-leaving]') !== null;

  if (!lost) return;

  for (const key of [nextKey, previousKey]) {
    if (key !== null && root !== null && focusTableRow(root, key)) return;
  }

  focusShellTarget('page-title', logger);
}

/**
 * The data table on shadcn `table` at the panel's compact density: rows of 32 px, cells padded 12 px, Data text,
 * technical names in Mono. Rows keep the server's order.
 */
export function DataTable({
  caption,
  columns,
  state,
  actionsAs = 'buttons',
  twoLines = false,
}: DataTableProps) {
  const logger = useLogger();
  const rows = state.status === 'ready' ? state.rows : NO_ROWS;

  const [shown, setShown] = useState<Shown>({
    rows,
    leaving: [],
    departure: null,
  });

  if (shown.rows !== rows) setShown(nextShown(shown, rows));

  const rootRef = useRef<HTMLDivElement>(null);
  const { departure, leaving } = shown;

  useLayoutEffect(() => {
    if (departure !== null) {
      moveFocusAfterDeparture(rootRef.current, departure, logger);
    }
  }, [departure, logger]);

  useEffect(() => {
    if (leaving.length === 0) return;

    const timer = window.setTimeout(
      () => setShown((current) => ({ ...current, leaving: [] })),
      LEAVE_MS,
    );

    return () => window.clearTimeout(timer);
  }, [leaving]);

  if (state.status === 'loading') {
    return (
      <LoadingTable caption={caption} columns={columns} twoLines={twoLines} />
    );
  }
  if (state.status === 'error') {
    return <LoadError message={state.message} onRetry={state.onRetry} />;
  }
  if (
    state.rows.length === 0 &&
    state.noMatches === undefined &&
    state.empty !== undefined
  ) {
    return <EmptyTable {...state.empty} />;
  }

  const hasActions = state.rows.some(
    (row) => row.actions !== undefined && row.actions.length > 0,
  );

  const columnCount = columns.length + (hasActions ? 1 : 0);

  // A result line is as wide as the visible block (`100cqw`), so it wraps there instead of scrolling with the table.
  const hasResult = [...state.rows, ...leaving.map((entry) => entry.row)].some(
    (row) => row.result !== undefined,
  );

  return (
    <div
      ref={rootRef}
      className={cn('flex flex-col', (hasResult || twoLines) && '@container')}
    >
      {twoLines && (
        <TwoLineRows
          caption={caption}
          columns={columns}
          rows={state.rows}
          noMatches={state.noMatches}
        />
      )}
      {/* `mb-px`: the table's scroll container would cut the last row's 3 px focus ring by its last pixel. */}
      <Table
        className={cn(
          'mb-px text-ui text-foreground',
          twoLines && NARROW_HIDDEN,
        )}
      >
        <TableCaption className="sr-only">{caption}</TableCaption>
        <HeaderRow columns={columns} withActions={hasActions} />
        <TableBody>
          {state.rows.length === 0 ? (
            <TableRow className="h-9 hover:bg-transparent touch:h-10">
              <TableCell
                colSpan={columnCount}
                className="px-3 text-muted-foreground"
              >
                {state.noMatches}
              </TableCell>
            </TableRow>
          ) : (
            displayRows(shown).map(({ row, leaving: isLeaving }) => (
              <RowGroup
                key={row.key}
                row={row}
                columns={columns}
                withActions={hasActions}
                actionsAs={actionsAs}
                leaving={isLeaving}
              />
            ))
          )}
        </TableBody>
      </Table>
      {state.more !== undefined && <LoadMore {...state.more} />}
    </div>
  );
}

/** What only the table shows, not its two-line variant. */
const NARROW_HIDDEN = '@max-[45rem]:hidden';

/** The two-line variant's list. */
function TwoLineRows({
  caption,
  columns,
  rows,
  noMatches,
}: {
  caption: string;
  columns: readonly DataTableColumn[];
  rows: readonly DataTableRow[];
  noMatches: string | undefined;
}) {
  if (rows.length === 0) {
    return (
      <p className="py-2 text-ui text-muted-foreground @[45rem]:hidden">
        {noMatches}
      </p>
    );
  }

  return (
    <ul
      aria-label={caption}
      className="-mx-2 divide-y divide-border @[45rem]:hidden"
    >
      {rows.map((row) => (
        <li
          key={row.key}
          data-row-key={row.key}
          className={cn(
            'flex gap-2 px-2 py-2',
            row.href !== undefined && 'relative hover:bg-state-hover',
            row.current === true && 'bg-state-active hover:bg-state-active',
          )}
        >
          {row.Icon !== undefined && <RecordAvatar Icon={row.Icon} />}
          <div className="flex min-w-0 flex-1 flex-col gap-0.5">
            <div className="text-ui text-foreground">
              {row.href === undefined ? (
                row.cells[0]
              ) : (
                <RowLink href={row.href} current={row.current}>
                  {row.cells[0]}
                </RowLink>
              )}
            </div>
            {/*
              Cells centred on one line: a badge with its icon and plain text otherwise sit on different baselines.
              Each cell brings its « · » in front; the line is shifted left by one separator and clipped across, so
              neither the first line nor one a wrap starts begins with a separator. Empty cells are left out.
            */}
            <div
              aria-hidden={row.href !== undefined}
              className="overflow-x-clip"
            >
              <div className="-ml-3 flex flex-wrap items-center gap-y-0.5 text-caption text-muted-foreground">
                {row.cells.map((cell, index) =>
                  index === 0 || isEmptyCell(cell) ? null : (
                    <span
                      key={columns[index]?.header ?? index}
                      className="inline-flex items-center"
                    >
                      <span aria-hidden className="w-3 shrink-0 text-center">
                        ·
                      </span>
                      {cell}
                    </span>
                  ),
                )}
              </div>
            </div>
            {row.result !== undefined && <ResultText result={row.result} />}
          </div>
        </li>
      ))}
    </ul>
  );
}

/** The sign of a record's kind in a circle; decorative. */
export function RecordAvatar({ Icon }: { Icon: LucideIcon }) {
  return (
    <span
      aria-hidden
      className="flex size-6 shrink-0 items-center justify-center rounded-full bg-muted text-muted-foreground"
    >
      <Icon className="size-3.5" />
    </span>
  );
}

/** 8 px between cells, 12 px from the table's edges. */
const headClass =
  'h-8 px-2 text-caption font-medium text-muted-foreground first:pl-3 last:pr-3';

const cellClass = 'px-2 py-0 align-middle first:pl-3 last:pr-3';

const alignClass = (column: DataTableColumn | undefined): string | undefined =>
  column?.align === 'end' ? 'text-right tabular-nums' : undefined;

const shrinks = (columns: readonly DataTableColumn[], index: number): boolean =>
  columns[index]?.shrinks ?? index === 0;

/** The `Collapsible` width props of a column's cell. */
const widthOf = (columns: readonly DataTableColumn[], index: number) => ({
  shrinks: shrinks(columns, index),
  narrow: columns[index]?.narrow === true,
});

function HeaderRow({
  columns,
  withActions,
  className,
}: {
  columns: readonly DataTableColumn[];
  withActions: boolean;
  className?: string | undefined;
}) {
  return (
    <TableHeader className={className}>
      <TableRow className="border-border hover:bg-transparent">
        {columns.map((column) => (
          <TableHead
            key={column.header}
            scope="col"
            className={cn(headClass, column.align === 'end' && 'text-right')}
          >
            {column.header}
          </TableHead>
        ))}
        {withActions && <td />}
      </TableRow>
    </TableHeader>
  );
}

type RowGroupProps = {
  row: DataTableRow;
  columns: readonly DataTableColumn[];
  withActions: boolean;
  actionsAs: 'buttons' | 'menu';
  leaving: boolean;
};

type CollapsibleProps = {
  children: ReactNode;
  /** The cell may get narrower than its content, down to 160 px; otherwise it is never narrower than its content. */
  shrinks?: boolean;
  /** With `shrinks`: down to 128 px below 640 px. */
  narrow?: boolean;
  className?: string;
};

/**
 * Cell content that collapses with its row: a 150 ms height and fade, instant under reduced motion. The clipping
 * `overflow-hidden` gives the content a zero minimum width, so the wrapper states the cell's width itself; a cell
 * that keeps its content's width clips only while its row leaves, which leaves a button's focus ring whole.
 */
function Collapsible({
  children,
  shrinks = false,
  narrow = false,
  className,
}: CollapsibleProps) {
  return (
    <div
      className={cn(
        'grid grid-rows-[1fr] transition-[grid-template-rows,opacity] duration-(--duration-fast) group-data-leaving/row:grid-rows-[0fr] group-data-leaving/row:opacity-0',
        shrinks ? (narrow ? 'min-w-32 sm:min-w-40' : 'min-w-40') : 'min-w-max',
      )}
    >
      <div
        className={cn(
          'min-h-0',
          shrinks
            ? 'overflow-hidden'
            : 'group-data-leaving/row:overflow-hidden',
          className,
        )}
      >
        {children}
      </div>
    </div>
  );
}

/** A record's row, its nested rows and its action error; they leave together. */
function RowGroup({
  row,
  columns,
  withActions,
  actionsAs,
  leaving,
}: RowGroupProps) {
  const t = useTranslations('admin.table');
  const [expanded, setExpanded] = useState(false);
  const textId = useId();

  const interactive =
    row.href !== undefined ||
    (row.actions !== undefined && row.actions.length > 0);

  const groupProps = {
    'data-row-key': row.key,
    'data-leaving': leaving ? '' : undefined,
    'aria-hidden': leaving ? true : undefined,
    inert: leaving,
  };

  const rowClass =
    'group/row h-9 border-border transition-[height] duration-(--duration-fast) hover:bg-transparent data-leaving:h-0 touch:h-10 touch:data-leaving:h-0';

  const columnCount = columns.length + (withActions ? 1 : 0);
  const lineUnder = row.result !== undefined || row.error !== undefined;
  const open = expanded && row.text !== undefined;
  const followed = (row.nested?.length ?? 0) > 0 || lineUnder || open;

  return (
    <>
      <TableRow
        {...groupProps}
        className={cn(
          rowClass,
          interactive && 'hover:bg-accent',
          row.href !== undefined && 'relative',
          row.current === true && 'bg-state-active hover:bg-state-active',
          row.Icon !== undefined && 'h-10',
          followed && 'border-b-0',
        )}
      >
        {row.cells.map((cell, index) => (
          <TableCell
            key={columns[index]?.header ?? index}
            className={cn(cellClass, alignClass(columns[index]))}
          >
            <Collapsible {...widthOf(columns, index)}>
              {index === 0 && row.href !== undefined ? (
                <div className="flex items-center gap-2">
                  {row.Icon !== undefined && <RecordAvatar Icon={row.Icon} />}
                  <div className="min-w-0 flex-1">
                    <RowLink href={row.href} current={row.current}>
                      {cell}
                    </RowLink>
                  </div>
                </div>
              ) : index === 0 && row.text !== undefined ? (
                <button
                  type="button"
                  data-row-expand
                  aria-expanded={expanded}
                  aria-controls={textId}
                  onClick={() => setExpanded(!expanded)}
                  className="flex w-full min-w-0 items-center gap-1.5 rounded-sm text-left focus-inset touch:min-h-10"
                >
                  <ChevronRightIcon
                    aria-hidden
                    className={cn(
                      'size-3.5 shrink-0 text-muted-foreground',
                      expanded && 'rotate-90',
                    )}
                  />
                  {cell}
                </button>
              ) : (
                cell
              )}
            </Collapsible>
          </TableCell>
        ))}
        {withActions && (
          <TableCell className={cn(cellClass, 'w-px text-right')}>
            <Collapsible className="relative z-10 flex justify-end gap-2">
              <RowActions
                name={row.name}
                actions={row.actions ?? []}
                actionsAs={actionsAs}
              />
            </Collapsible>
          </TableCell>
        )}
      </TableRow>
      {open && (
        <TableRow
          {...groupProps}
          className={cn(
            'border-border hover:bg-transparent',
            lineUnder && 'border-b-0',
          )}
        >
          <TableCell colSpan={columnCount} className="pr-3 pb-2 pl-8">
            <Collapsible shrinks>
              <p
                id={textId}
                className="text-ui wrap-break-word whitespace-pre-wrap text-foreground"
              >
                {row.text}
              </p>
            </Collapsible>
          </TableCell>
        </TableRow>
      )}
      {row.nested?.map((nested, nestedIndex) => (
        <TableRow
          key={nested.key}
          {...groupProps}
          className={cn(
            rowClass,
            (nestedIndex < (row.nested?.length ?? 0) - 1 || lineUnder) &&
              'border-b-0',
          )}
        >
          {nested.cells.map((cell, index) => (
            <TableCell
              key={columns[index]?.header ?? index}
              className={cn(
                cellClass,
                alignClass(columns[index]),
                index === 0 && 'pl-9',
              )}
            >
              <Collapsible {...widthOf(columns, index)}>
                {index === 0 && (
                  <span className="sr-only">
                    {t('nestedIn', { parent: row.name })}
                  </span>
                )}
                {cell}
              </Collapsible>
            </TableCell>
          ))}
          {withActions && <TableCell className={cellClass} />}
        </TableRow>
      ))}
      {row.result !== undefined && (
        <TableRow
          {...groupProps}
          className={cn(
            'border-border hover:bg-transparent',
            row.error !== undefined && 'border-b-0',
          )}
        >
          <TableCell colSpan={columnCount} className="p-0 whitespace-normal">
            <ResultLine result={row.result} />
          </TableCell>
        </TableRow>
      )}
      {row.error !== undefined && (
        <TableRow
          {...groupProps}
          className="border-border hover:bg-transparent"
        >
          <TableCell
            colSpan={columnCount}
            className="px-3 pb-1.5 whitespace-normal"
          >
            <Collapsible shrinks>
              <p
                role="alert"
                className="text-caption font-medium text-destructive"
              >
                {row.error}
              </p>
            </Collapsible>
          </TableCell>
        </TableRow>
      )}
    </>
  );
}

/**
 * The line under a row of the table. It sticks to the visible block's left edge at the block's width, so it wraps
 * instead of scrolling with a wide table.
 */
function ResultLine({ result }: { result: DataTableResult }) {
  return (
    <div className="sticky left-0 w-[100cqw] px-3 pb-1.5">
      <Collapsible shrinks>
        <ResultText result={result} />
      </Collapsible>
    </div>
  );
}

/**
 * The outcome of an action: the region `status` announces start and outcome politely, and a standing failure has no such
 * region.
 */
function ResultText({ result }: { result: DataTableResult }) {
  const standing = result.state === 'standing_failure';
  const failed = standing || result.state === 'failed';
  return (
    <>
      <span role={standing ? undefined : 'status'} className="sr-only">
        {result.announcement}
      </span>
      <p
        aria-hidden
        className={cn(
          'flex items-start gap-1 text-caption font-medium',
          failed ? 'text-destructive' : 'text-muted-foreground',
        )}
      >
        {result.state === 'pending' && (
          <LoaderCircleIcon
            aria-hidden
            className="size-3.5 shrink-0 animate-spin"
          />
        )}
        {failed && <CircleXIcon aria-hidden className="size-3.5 shrink-0" />}
        {result.state === 'ok' && (
          <StateBadge state="ok">{result.badge}</StateBadge>
        )}
        <span className="min-w-0 break-words">{result.text}</span>
      </p>
    </>
  );
}

/** Link row: the link sits in the first cell and its `::after` covers the row, so the whole row opens the record. */
function RowLink({
  href,
  current = false,
  children,
}: {
  href: string;
  current?: boolean | undefined;
  children: ReactNode;
}) {
  return (
    <AppLink
      href={href}
      aria-current={current ? 'true' : undefined}
      className="outline-none after:absolute after:inset-0 after:rounded-sm focus-visible:after:outline-2 focus-visible:after:-outline-offset-2 focus-visible:after:outline-ring"
    >
      {children}
    </AppLink>
  );
}

function RowActions({
  name,
  actions,
  actionsAs,
}: {
  name: string;
  actions: readonly DataTableAction[];
  actionsAs: 'buttons' | 'menu';
}) {
  if (actions.length === 0) return null;
  if (actionsAs === 'menu') {
    const menu = actions.filter((action) => action.inline !== true);
    return (
      <>
        {actions
          .filter((action) => action.inline === true)
          .map((action) => (
            <ActionButton
              key={action.label}
              name={name}
              action={action}
              busy={action.pending === true}
            />
          ))}
        {menu.length > 0 && <ActionsMenu name={name} actions={menu} />}
      </>
    );
  }

  const busy = actions.some((action) => action.pending === true);
  return actions.map((action) => (
    <ActionButton key={action.label} name={name} action={action} busy={busy} />
  ));
}

/** An action as an `outline` 28 px button named "{action}: {record}"; a pending one shows its spinner. */
function ActionButton({
  name,
  action,
  busy,
}: {
  name: string;
  action: DataTableAction;
  busy: boolean;
}) {
  const t = useTranslations('admin.table');
  return (
    <Button
      variant="outline"
      size="sm"
      className="h-7 touch:h-9"
      aria-label={t('action', { action: action.label, record: name })}
      disabled={busy || action.disabled === true}
      onClick={action.onSelect}
    >
      {action.pending === true && <Spinner />}
      {action.label}
    </Button>
  );
}

/** The «⋯» menu of a record's actions: in a table row and in a record page's header. */
export function ActionsMenu({
  name,
  actions,
}: {
  name: string;
  actions: readonly DataTableAction[];
}) {
  const t = useTranslations('admin.table');
  const busy = actions.some((action) => action.pending === true);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        disabled={busy}
        render={
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={t('menu', { record: name })}
            aria-haspopup="menu"
          />
        }
      >
        {busy ? <Spinner /> : <MoreHorizontalIcon aria-hidden />}
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-auto min-w-40">
        {actions.map((action) => (
          <DropdownMenuItem
            key={action.label}
            disabled={action.disabled === true}
            onClick={action.onSelect}
          >
            {action.label}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function Spinner() {
  return <LoaderCircleIcon aria-hidden className="animate-spin" />;
}

/** Loading: the header and six skeleton rows of different widths; screen readers hear the table's name. */
function LoadingTable({
  caption,
  columns,
  twoLines,
}: {
  caption: string;
  columns: readonly DataTableColumn[];
  twoLines: boolean;
}) {
  const count = Math.max(columns.length, 1);
  return (
    <div
      role="status"
      aria-label={caption}
      className={cn(twoLines && '@container')}
    >
      <Table aria-hidden className="text-ui">
        {columns.length > 0 && (
          <HeaderRow
            columns={columns}
            withActions={false}
            className={cn(twoLines && NARROW_HIDDEN)}
          />
        )}
        <TableBody>
          {SKELETON_WIDTHS.map((width) => (
            <TableRow
              key={width}
              className="h-9 border-border hover:bg-transparent touch:h-10"
            >
              {Array.from({ length: count }, (_, index) => (
                <TableCell key={index} className={cellClass}>
                  <Skeleton className={cn('h-3', width)} />
                </TableCell>
              ))}
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}

/** "Couldn't load …" and "Retry" in place of content that did not load. */
export function LoadError({
  message,
  onRetry,
}: {
  message: string;
  onRetry: () => void;
}) {
  return (
    <div
      role="status"
      className="flex flex-col items-center gap-3 py-8 text-ui text-foreground"
    >
      <p>{message}</p>
      <RetryButton onClick={onRetry} />
    </div>
  );
}

function RetryButton({ onClick }: { onClick: () => void }) {
  const t = useTranslations('admin.table');
  return (
    <Button variant="outline" size="sm" onClick={onClick}>
      <RotateCwIcon aria-hidden />
      {t('retry')}
    </Button>
  );
}

/** Empty: no header; the icon, then the screen's two lines. Its action is the screen's main button in the header. */
export function EmptyTable({ Icon, title, description }: DataTableEmpty) {
  return (
    <div className="flex flex-col items-center gap-1 py-12 text-center">
      <Icon aria-hidden className="mb-2 size-6 text-muted-foreground" />
      <p className="text-ui font-medium text-foreground">{title}</p>
      {description !== undefined && (
        <p className="text-caption text-muted-foreground">{description}</p>
      )}
    </div>
  );
}

function LoadMore({ onLoadMore, loading, error }: DataTableMore) {
  const t = useTranslations('admin.table');
  if (error !== undefined) {
    return (
      <div className="flex flex-col items-center gap-2 py-2">
        <p role="alert" className="text-caption font-medium text-destructive">
          {error}
        </p>
        <RetryButton onClick={onLoadMore} />
      </div>
    );
  }

  return (
    <div className="flex justify-center py-2">
      <Button
        variant="ghost"
        size="sm"
        className="h-7 touch:h-9"
        disabled={loading}
        onClick={onLoadMore}
      >
        {loading && <Spinner />}
        {t('loadMore')}
      </Button>
    </div>
  );
}
