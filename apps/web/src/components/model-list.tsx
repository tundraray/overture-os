'use client';

import {
  useEffect,
  useId,
  useRef,
  useState,
  type ReactNode,
  type Ref,
} from 'react';
import { Combobox } from '@base-ui/react/combobox';
import { Menu as MenuPrimitive } from '@base-ui/react/menu';
import { Select as SelectPrimitive } from '@base-ui/react/select';
import {
  CheckIcon,
  ChevronDownIcon,
  LoaderCircleIcon,
  SearchIcon,
} from 'lucide-react';
import { useTranslations } from 'next-intl';
import { modelProvider } from '@overture-os/contracts';
import { cn } from '@/lib/utils';

import { StateBadge } from '@/components/state-badge';
import {
  SHEET_BACKDROP,
  SHEET_POPUP,
  SHEET_POSITIONER,
  SheetHandle,
} from '@/components/ui/bottom-sheet';
import { Button } from '@/components/ui/button';
import {
  DROPDOWN_MENU_ROW,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
} from '@/components/ui/dropdown-menu';
import {
  SELECT_TRIGGER,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { useShellServices } from '@/lib/shell/shell-services';
import {
  USER_SEARCH_DELAY_MS,
  useDebouncedValue,
} from '@/hooks/use-debounced-value';
import {
  modelListView,
  type ModelListPinned,
  type ModelListRow,
} from './model-list-view';

/** A row of the long list: 32 px, 40 px in the sheet (model-list.md, item 3 and Variants). */
const SEARCH_ROW =
  'relative flex h-8 cursor-default items-center gap-2 rounded-md pr-2 pl-7 text-ui text-foreground outline-hidden select-none data-disabled:text-muted-foreground data-highlighted:bg-state-active max-md:h-10';

const GROUP_LABEL =
  'flex h-7 items-center px-2 text-caption font-medium text-muted-foreground';

/** The slot of the check (or the saving spinner) on the left of a row. */
const MARK_SLOT =
  'pointer-events-none absolute left-2 flex items-center justify-center';

/**
 * A radio row of a menu on the menu primitives: the check (or the saving spinner) on the left, the name, a description
 * under it and what stands on the right (model-picker.md, items 6, 7 and 14; model-list.md, item 3). The menu stays
 * open after a choice.
 */
export function MenuCheckItem({
  value,
  disabled,
  pending,
  name,
  label,
  description,
  aside,
}: {
  value: string;
  disabled: boolean;
  pending: boolean;
  name: string;
  label?: string;
  description?: string | null;
  aside?: ReactNode;
}) {
  const descriptionId = useId();
  const described = description !== undefined && description !== null;
  return (
    <MenuPrimitive.RadioItem
      value={value}
      disabled={disabled}
      closeOnClick={false}
      aria-label={label}
      aria-describedby={described ? descriptionId : undefined}
      className={cn(
        DROPDOWN_MENU_ROW,
        'pl-7',
        disabled && 'text-muted-foreground',
      )}
    >
      <span className={MARK_SLOT}>
        {pending ? (
          <LoaderCircleIcon className="size-3.5 animate-spin" aria-hidden />
        ) : (
          <MenuPrimitive.RadioItemIndicator>
            <CheckIcon className="size-3.5" />
          </MenuPrimitive.RadioItemIndicator>
        )}
      </span>
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="truncate">{name}</span>
        {described && (
          <span
            id={descriptionId}
            className="line-clamp-2 text-caption text-muted-foreground"
          >
            {description}
          </span>
        )}
      </span>
      {aside}
    </MenuPrimitive.RadioItem>
  );
}

/** Where the place's list stands: the rows, their read, or its failure with «Retry» (model-list.md, States). */
export type ModelListState = 'loading' | 'error' | 'ready';

type MenuListProps = {
  variant: 'menu';
  rows: readonly ModelListRow[];
  selected: string | null;
  onSelect: (model: string) => void;
  state: ModelListState;
  onRetry: () => void;
  /** The model being saved: its row spins (model-picker.md, «Сохраняем»). */
  pending: string | null;
  /** A save is under way: no row can be chosen. */
  busy: boolean;
};

type FieldListProps = {
  variant: 'field';
  /** The closed field's id, for its label. */
  id: string;
  rows: readonly ModelListRow[];
  /** `null` — the pinned row, or nothing when there is none. */
  selected: string | null;
  /** The row above the models (model-list.md, item 5): choosing it gives `null`. */
  pinned: ModelListPinned | null;
  onSelect: (model: string | null) => void;
  state: ModelListState;
  /** Reads the models again; a place whose read cannot fail here gives none. */
  onRetry?: () => void;
  /** Nothing to choose from, or the form is saving: the field does not open. */
  disabled: boolean;
  invalid: boolean;
  /** The ids of the field's hint, warning and error. */
  describedBy: string | undefined;
};

export type ModelListProps = MenuListProps | FieldListProps;

/**
 * The model list (model-list.md; model-catalogue KD-1) in one of its two places. In a menu: up to eight rows — radio
 * items of the menu with the provider on the right; from the ninth — a `Combobox` inside the popup with the search
 * field on top and groups by provider; the place saves the choice and the menu stays open. In a form field: up to
 * eight rows — the form's `Select`; from the ninth — a `Combobox` opened under the field with the search field on
 * top; a choice closes it and the form's button saves it. The place gives the rows with their reasons.
 */
export function ModelList(props: ModelListProps) {
  return props.variant === 'field' ? (
    <FieldList {...props} />
  ) : (
    <MenuList {...props} />
  );
}

function MenuList(props: MenuListProps) {
  const t = useTranslations('common.modelList');
  const { rows, selected, state } = props;
  if (state === 'loading')
    return (
      <div className="flex flex-col gap-1 p-1">
        {[0, 1, 2, 3].map((index) => (
          <Skeleton key={index} className="h-6 w-full" />
        ))}
      </div>
    );
  if (state === 'error')
    return (
      <>
        <p className="px-2 py-[0.3125rem] text-caption text-destructive">
          {t('loadFailed')}
        </p>
        <DropdownMenuItem closeOnClick={false} onClick={props.onRetry}>
          {t('retry')}
        </DropdownMenuItem>
      </>
    );
  const view = modelListView({ rows, pinned: null, selected, query: '' });
  if (view.mode === 'search') return <SearchList {...props} />;
  return (
    <DropdownMenuRadioGroup
      value={selected ?? ''}
      onValueChange={(value: string) => props.onSelect(value)}
    >
      {view.rows.map((row) => (
        <MenuCheckItem
          key={row.model}
          value={row.model}
          disabled={props.busy || row.unavailable !== null}
          pending={props.pending === row.model}
          name={row.name}
          label={rowName(t, row)}
          aside={<RowAside row={row} provider />}
        />
      ))}
    </DropdownMenuRadioGroup>
  );
}

type ListTranslator = ReturnType<typeof useTranslations<'common.modelList'>>;

/** «{model}, {provider}» and, when the row cannot be chosen, «, {reason}» (model-list.md, Accessibility). */
const rowName = (t: ListTranslator, row: ModelListRow): string =>
  t('row', {
    name: row.name,
    provider: modelProvider(row.model),
    reason: row.unavailable ?? 'none',
  });

/** The right side of a row: the reason of an unavailable row, else the provider when there are no groups. */
function RowAside({ row, provider }: { row: ModelListRow; provider: boolean }) {
  if (row.unavailable !== null)
    return <StateBadge state="off">{row.unavailable}</StateBadge>;
  return (
    <>
      {row.detail !== null && (
        <span className="text-caption text-muted-foreground">{row.detail}</span>
      )}
      {provider && (
        <span className="text-caption text-muted-foreground">
          {modelProvider(row.model)}
        </span>
      )}
    </>
  );
}

/**
 * The long list: the search field stays on top and holds the focus, the rows filter after each typed character and
 * are grouped by provider (model-list.md, «Больше восьми моделей»). The menu around it would take the field's keys for
 * its own item navigation and typeahead, so only Esc leaves the block: it closes the submenu and returns the focus to
 * its item (model-catalogue DD, Risks).
 */
function SearchList({
  rows,
  selected,
  onSelect,
  pending,
  busy,
}: MenuListProps) {
  const t = useTranslations('common.modelList');
  const [query, setQuery] = useState('');
  const input = useRef<HTMLInputElement>(null);
  const view = modelListView({ rows, pinned: null, selected, query });

  useEffect(() => {
    input.current?.focus();
  }, []);
  useFoundAnnouncement(query, foundCount(view));

  const item = (row: ModelListRow) => (
    <SearchItem
      key={row.model}
      row={row}
      label={rowName(t, row)}
      disabled={busy}
      pending={pending === row.model}
    />
  );

  return (
    // The block keeps every key but Esc from the menu around it (see above).
    <div
      role="presentation"
      onKeyDown={(event) => {
        if (event.key !== 'Escape') event.stopPropagation();
      }}
    >
      <Combobox.Root
        inline
        open
        value={selected}
        onValueChange={(value: string | null) => {
          if (value !== null && value !== selected) onSelect(value);
        }}
        inputValue={query}
        onInputValueChange={(value, details) => {
          // Choosing a row would put its label in the field; only typing changes it.
          if (
            details.reason === 'input-change' ||
            details.reason === 'input-clear'
          )
            setQuery(value);
        }}
        filter={null}
        autoHighlight
        itemToStringLabel={() => ''}
      >
        <SearchInput inputRef={input} />
        <Combobox.List className="max-h-90 overflow-y-auto p-1 max-md:max-h-none">
          <SearchRows view={view} item={item} />
        </Combobox.List>
        <NothingFound view={view} />
      </Combobox.Root>
    </div>
  );
}

type SearchView = ReturnType<typeof modelListView>;

/** The rows the search shows: the selected unavailable model, then every group's rows. */
const foundCount = (view: SearchView): number =>
  view.mode === 'search'
    ? (view.lead === null ? 0 : 1) +
      view.groups.reduce((sum, group) => sum + group.rows.length, 0)
    : view.rows.length;

/** One polite announcement per query once typing pauses (model-list.md, Accessibility). */
export function useFoundAnnouncement(query: string, count: number): void {
  const { announcer } = useShellServices();
  const settled = useDebouncedValue(query.trim(), USER_SEARCH_DELAY_MS);
  const announced = useRef('');
  useEffect(() => {
    if (settled === '' || settled === announced.current) return;
    announced.current = settled;
    announcer
      .getState()
      .announce(
        count > 0 ? 'announce.modelsFound' : 'announce.modelsNotFound',
        count > 0 ? { count } : undefined,
      );
  }, [settled, count, announcer]);
}

/** A row of the long list: the check (or the saving spinner), the name, the reason or the second caption. */
function SearchItem({
  row,
  label,
  disabled,
  pending,
}: {
  row: ModelListRow;
  label: string;
  disabled: boolean;
  pending: boolean;
}) {
  return (
    <Combobox.Item
      value={row.model}
      disabled={disabled || row.unavailable !== null}
      aria-label={label}
      className={SEARCH_ROW}
    >
      <span className={MARK_SLOT}>
        {pending ? (
          <LoaderCircleIcon className="size-3.5 animate-spin" aria-hidden />
        ) : (
          <Combobox.ItemIndicator>
            <CheckIcon className="size-3.5" />
          </Combobox.ItemIndicator>
        )}
      </span>
      <span className="min-w-0 flex-1 truncate">{row.name}</span>
      <RowAside row={row} provider={false} />
    </Combobox.Item>
  );
}

/** The selected unavailable model first, then the groups by provider (model-list.md, «Порядок»). */
function SearchRows({
  view,
  item,
}: {
  view: SearchView;
  item: (row: ModelListRow) => ReactNode;
}) {
  if (view.mode !== 'search') return null;
  return (
    <>
      {view.lead !== null && item(view.lead)}
      {view.groups.map((group) => (
        <Combobox.Group key={group.provider}>
          <Combobox.GroupLabel className={GROUP_LABEL}>
            {group.provider}
          </Combobox.GroupLabel>
          {group.rows.map(item)}
        </Combobox.Group>
      ))}
    </>
  );
}

function NothingFound({ view }: { view: SearchView }) {
  const t = useTranslations('common.modelList');
  if (foundCount(view) > 0) return null;
  return (
    <p className="flex h-8 items-center justify-center text-caption text-muted-foreground">
      {t('nothing')}
    </p>
  );
}

/** The search field on top of the long list (model-list.md, item 1). */
function SearchInput({ inputRef }: { inputRef?: Ref<HTMLInputElement> }) {
  const t = useTranslations('common.modelList');
  return (
    <div className="flex h-9 shrink-0 items-center gap-2 border-b border-border px-2">
      <SearchIcon
        aria-hidden
        className="size-4 shrink-0 text-subtle-foreground"
      />
      <Combobox.Input
        ref={inputRef}
        placeholder={t('find')}
        aria-label={t('find')}
        className="h-full min-w-0 flex-1 bg-transparent text-ui text-foreground outline-hidden placeholder:text-muted-foreground"
      />
    </div>
  );
}

/** A model id always holds «/», so this value of the pinned row never collides with one. */
const PINNED = 'pinned';

/** The closed field (model-list.md, «В поле формы»): «{name} · {provider}», and the badge of an unavailable model. */
function ClosedValue({
  rows,
  selected,
  pinned,
}: Pick<FieldListProps, 'rows' | 'selected' | 'pinned'>) {
  if (selected === null) return pinned?.label ?? null;
  const row = rows.find((candidate) => candidate.model === selected);
  if (row === undefined) return selected;
  const text = [row.name, modelProvider(row.model), row.detail]
    .filter((part) => part !== null)
    .join(' · ');
  return (
    <span className="flex min-w-0 items-center gap-2">
      <span className="truncate">{text}</span>
      {row.unavailable !== null && (
        <StateBadge state="off">{row.unavailable}</StateBadge>
      )}
    </span>
  );
}

/**
 * The list in a form field: its read state, then the form's `Select` up to eight model rows, and from the ninth a
 * search under the field (model-list.md, variant «В поле формы»).
 */
function FieldList(props: FieldListProps) {
  const t = useTranslations('common.modelList');
  if (props.state === 'error')
    return (
      <div className="flex flex-col items-start gap-1">
        <p className="text-caption text-destructive">{t('loadFailed')}</p>
        {props.onRetry !== undefined && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={props.onRetry}
          >
            {t('retry')}
          </Button>
        )}
      </div>
    );
  const view = modelListView({
    rows: props.rows,
    pinned: props.pinned,
    selected: props.selected,
    query: '',
  });
  return view.mode === 'search' ? (
    <FieldSearch {...props} />
  ) : (
    <FieldSelect {...props} rows={view.rows} />
  );
}

/** Up to eight model rows: the form's `Select` with the pinned row on top. */
function FieldSelect({
  id,
  rows,
  selected,
  pinned,
  onSelect,
  state,
  disabled,
  invalid,
  describedBy,
}: FieldListProps) {
  const t = useTranslations('common.modelList');
  return (
    <Select
      value={selected ?? (pinned === null ? null : PINNED)}
      disabled={disabled || state === 'loading'}
      onValueChange={(next) => {
        if (typeof next === 'string') onSelect(next === PINNED ? null : next);
      }}
    >
      <SelectTrigger
        id={id}
        className="w-full"
        aria-invalid={invalid}
        aria-describedby={describedBy}
      >
        <SelectValue>
          {() => (
            <ClosedValue rows={rows} selected={selected} pinned={pinned} />
          )}
        </SelectValue>
      </SelectTrigger>
      <SelectContent>
        {pinned !== null && (
          <>
            <SelectItem value={PINNED}>{pinned.label}</SelectItem>
            <SelectPrimitive.Separator className="my-1 h-px bg-border" />
          </>
        )}
        {rows.map((row) => (
          <SelectItem
            key={row.model}
            value={row.model}
            disabled={row.unavailable !== null}
            aria-label={rowName(t, row)}
          >
            <span className="min-w-0 flex-1 truncate">{row.name}</span>
            <RowAside row={row} provider />
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

/**
 * From the ninth model row: the field opens a `Combobox` under it with the search field on top, which takes the focus;
 * Enter or a click chooses and closes it, Esc closes it back to the field.
 */
function FieldSearch({
  id,
  rows,
  selected,
  pinned,
  onSelect,
  state,
  disabled,
  invalid,
  describedBy,
}: FieldListProps) {
  const t = useTranslations('common.modelList');
  const [query, setQuery] = useState('');
  const view = modelListView({ rows, pinned, selected, query });
  useFoundAnnouncement(query, foundCount(view));
  const item = (row: ModelListRow) => (
    <SearchItem
      key={row.model}
      row={row}
      label={rowName(t, row)}
      disabled={false}
      pending={false}
    />
  );
  return (
    <Combobox.Root
      value={selected ?? (pinned === null ? null : PINNED)}
      onValueChange={(next: string | null) => {
        if (next !== null) onSelect(next === PINNED ? null : next);
      }}
      onOpenChange={(open) => {
        if (!open) setQuery('');
      }}
      inputValue={query}
      onInputValueChange={(value, details) => {
        // Choosing a row would put its label in the field; only typing changes it.
        if (
          details.reason === 'input-change' ||
          details.reason === 'input-clear'
        )
          setQuery(value);
      }}
      filter={null}
      autoHighlight
      itemToStringLabel={() => ''}
      disabled={disabled || state === 'loading'}
    >
      <Combobox.Trigger
        id={id}
        aria-invalid={invalid}
        aria-describedby={describedBy}
        className={cn(SELECT_TRIGGER, 'h-9 w-full')}
      >
        <span className="flex min-w-0 flex-1 text-left">
          <ClosedValue rows={rows} selected={selected} pinned={pinned} />
        </span>
        <ChevronDownIcon className="pointer-events-none size-4 text-muted-foreground" />
      </Combobox.Trigger>
      <Combobox.Portal>
        <Combobox.Backdrop className={SHEET_BACKDROP} />
        <Combobox.Positioner
          sideOffset={4}
          align="start"
          className={cn('isolate z-50', SHEET_POSITIONER)}
        >
          <Combobox.Popup
            className={cn(
              'flex max-h-[min(var(--available-height),22.5rem)] w-(--anchor-width) min-w-80 flex-col overflow-hidden rounded-md border bg-popover text-popover-foreground shadow-md',
              SHEET_POPUP,
            )}
          >
            <SheetHandle />
            <SearchInput />
            <Combobox.List className="min-h-0 flex-1 overflow-y-auto p-1">
              {view.pinned !== null && (
                <>
                  <Combobox.Item value={PINNED} className={SEARCH_ROW}>
                    <span className={MARK_SLOT}>
                      <Combobox.ItemIndicator>
                        <CheckIcon className="size-3.5" />
                      </Combobox.ItemIndicator>
                    </span>
                    <span className="min-w-0 flex-1 truncate">
                      {view.pinned.label}
                    </span>
                  </Combobox.Item>
                  <Combobox.Separator className="my-1 h-px bg-border" />
                </>
              )}
              <SearchRows view={view} item={item} />
            </Combobox.List>
            <NothingFound view={view} />
          </Combobox.Popup>
        </Combobox.Positioner>
      </Combobox.Portal>
    </Combobox.Root>
  );
}
