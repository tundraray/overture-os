'use client';

import { Select as SelectPrimitive } from '@base-ui/react/select';
import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { useTranslations } from 'use-intl';

import { providerTitle } from '@overture-os/client';

import {
  modelListView,
  useDebouncedValue,
  USER_SEARCH_DELAY_MS,
  type ModelListPinned,
  type ModelListRow,
} from '../lib';

import { Button } from './button';
import {
  Combobox,
  ComboboxGroup,
  ComboboxGroupLabel,
  ComboboxSearchItem,
  ComboboxSearchPopup,
  ComboboxSeparator,
  ComboboxTrigger,
  SEARCH_EMPTY,
} from './combobox';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from './select';
import { StateBadge } from './state-badge';

/** The heading of a group in a menu or a palette list. */
export const GROUP_LABEL =
  'flex h-7 items-center px-2 text-caption font-medium text-muted-foreground';

/** Where the place's list stands: the rows, their read, or its failure with «Retry». */
export type ModelListState = 'loading' | 'error' | 'ready';

type FieldListProps = {
  /** The closed field's id, for its label. */
  id: string;
  rows: readonly ModelListRow[];
  /** `null` — the pinned row, or nothing when there is none. */
  selected: string | null;
  /** The row above the models: choosing it gives `null`. */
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

type ListTranslator = ReturnType<typeof useTranslations<'common.modelList'>>;

/** «{model}, {provider}» and, when the row cannot be chosen, «, {reason}». */
const rowName = (t: ListTranslator, row: ModelListRow): string =>
  t('row', {
    name: row.name,
    provider: providerTitle(row.model),
    reason: row.unavailable ?? 'none',
  });

/** The right side of a row: the reason of an unavailable row, else the provider when there are no groups. */
function RowAside({ row, provider }: { row: ModelListRow; provider: boolean }) {
  if (row.unavailable !== null) {
    return <StateBadge state="off">{row.unavailable}</StateBadge>;
  }

  return (
    <>
      {row.detail !== null && (
        <span className="text-caption text-muted-foreground">{row.detail}</span>
      )}
      {provider && (
        <span className="text-caption text-muted-foreground">
          {providerTitle(row.model)}
        </span>
      )}
    </>
  );
}

/** The `Combobox` props of a long list: the search field holds the query and the first found row is highlighted. */
const searchProps = (query: string, setQuery: (query: string) => void) => ({
  inputValue: query,
  onInputValueChange: (value: string, details: { reason: string }): void => {
    // Choosing a row would put its label in the field; only typing changes it.
    if (details.reason === 'input-change' || details.reason === 'input-clear') {
      setQuery(value);
    }
  },
  filter: null,
  autoHighlight: true,
  itemToStringLabel: () => '',
});

type SearchView = ReturnType<typeof modelListView>;

/** The rows the search shows: the selected unavailable model, then every group's rows. */
const foundCount = (view: SearchView): number =>
  view.mode === 'search'
    ? (view.lead === null ? 0 : 1) +
      view.groups.reduce((sum, group) => sum + group.rows.length, 0)
    : view.rows.length;

export const ModelSearchAnnouncer = createContext<
  ((count: number) => void) | null
>(null);

/** One polite announcement per query once typing pauses. */
export function useFoundAnnouncement(query: string, count: number): void {
  const announce = useContext(ModelSearchAnnouncer);
  const settled = useDebouncedValue(query.trim(), USER_SEARCH_DELAY_MS);
  const announced = useRef('');

  useEffect(() => {
    if (settled === '' || settled === announced.current) return;

    announced.current = settled;
    announce?.(count);
  }, [settled, count, announce]);
}

/** A row of the long list: the check, the name, the reason or the second caption. */
function SearchItem({ row, label }: { row: ModelListRow; label: string }) {
  return (
    <ComboboxSearchItem
      value={row.model}
      disabled={row.unavailable !== null}
      aria-label={label}
    >
      <span className="min-w-0 flex-1 truncate">{row.name}</span>
      <RowAside row={row} provider={false} />
    </ComboboxSearchItem>
  );
}

/** The selected unavailable model first, then the groups by provider. */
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
        <ComboboxGroup key={group.provider}>
          <ComboboxGroupLabel className={GROUP_LABEL}>
            {group.provider}
          </ComboboxGroupLabel>
          {group.rows.map(item)}
        </ComboboxGroup>
      ))}
    </>
  );
}

function NothingFound({ view }: { view: SearchView }) {
  const t = useTranslations('common.modelList');
  if (foundCount(view) > 0) return null;

  return <p className={SEARCH_EMPTY}>{t('nothing')}</p>;
}

/** A model id always holds «/», so this value of the pinned row never collides with one. */
const PINNED = 'pinned';

/** The closed field: «{name} · {provider}», and the badge of an unavailable model. */
function ClosedValue({
  rows,
  selected,
  pinned,
}: Pick<FieldListProps, 'rows' | 'selected' | 'pinned'>) {
  if (selected === null) return pinned?.label ?? null;

  const row = rows.find((candidate) => candidate.model === selected);
  if (row === undefined) return selected;

  const text = [row.name, providerTitle(row.model), row.detail]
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
 * The model list in a form field: its read state, then the form's `Select` up to eight model rows, and from the ninth a
 * search under the field. A choice closes it and the form's button saves it.
 */
export function ModelFieldList(props: FieldListProps) {
  const t = useTranslations('common.modelList');
  if (props.state === 'error') {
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
  }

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
    <SearchItem key={row.model} row={row} label={rowName(t, row)} />
  );

  return (
    <Combobox
      value={selected ?? (pinned === null ? null : PINNED)}
      onValueChange={(next: string | null) => {
        if (next !== null) onSelect(next === PINNED ? null : next);
      }}
      onOpenChange={(open) => {
        if (!open) setQuery('');
      }}
      {...searchProps(query, setQuery)}
      disabled={disabled || state === 'loading'}
    >
      <ComboboxTrigger
        id={id}
        aria-invalid={invalid}
        aria-describedby={describedBy}
      >
        <span className="flex min-w-0 flex-1 text-left">
          <ClosedValue rows={rows} selected={selected} pinned={pinned} />
        </span>
      </ComboboxTrigger>
      <ComboboxSearchPopup
        searchLabel={t('find')}
        empty={<NothingFound view={view} />}
        className="min-w-80"
      >
        {view.pinned !== null && (
          <>
            <ComboboxSearchItem value={PINNED}>
              <span className="min-w-0 flex-1 truncate">
                {view.pinned.label}
              </span>
            </ComboboxSearchItem>
            <ComboboxSeparator className="my-1 h-px bg-border" />
          </>
        )}
        <SearchRows view={view} item={item} />
      </ComboboxSearchPopup>
    </Combobox>
  );
}
