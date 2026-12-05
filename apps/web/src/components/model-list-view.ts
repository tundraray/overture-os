import { modelProvider } from '@overture-os/contracts';
import { foldForMatch } from '@/lib/fold-for-match';

/** A model row of `ModelList` (model-catalogue design-web, Contract `ModelList`). The provider comes from the id (ADR-0018). */
export type ModelListRow = {
  model: string;
  name: string;
  /** A second caption, such as an embedding model's dimensions; `null` — none. */
  detail: string | null;
  /** Why the place does not let the row be chosen, in its words; `null` — it can be chosen. */
  unavailable: string | null;
};

/** The row above the models that stands for "no model of its own" (model-list.md, item 5). */
export type ModelListPinned = { label: string };

export type ModelListGroup = { provider: string; rows: ModelListRow[] };

export type ModelListView =
  | { mode: 'short'; pinned: ModelListPinned | null; rows: ModelListRow[] }
  | {
      mode: 'search';
      pinned: ModelListPinned | null;
      /** The selected model that cannot be chosen: first, outside the groups. */
      lead: ModelListRow | null;
      groups: ModelListGroup[];
    };

/** Up to this many model rows the list is read by eye; from the next one it searches and groups (model-list.md). */
const SHORT_LIST_MAX = 8;

const providerOf = (row: ModelListRow): string => modelProvider(row.model);

/** Working rows before unavailable ones, then by provider, then by name. */
const byPlace = (a: ModelListRow, b: ModelListRow): number =>
  Number(a.unavailable !== null) - Number(b.unavailable !== null) ||
  providerOf(a).localeCompare(providerOf(b)) ||
  a.name.localeCompare(b.name);

/**
 * What `ModelList` shows (model-list.md, «Порядок», «Поиск»): the mode by the number of model rows — the pinned row is
 * not counted and hides while a query is typed; the rows whose name or id holds the query, case and yo/ie folded; the selected
 * unavailable model first; in search mode, groups by provider with unavailable rows last in each.
 */
export function modelListView({
  rows,
  pinned,
  selected,
  query,
}: {
  rows: readonly ModelListRow[];
  pinned: ModelListPinned | null;
  selected: string | null;
  query: string;
}): ModelListView {
  const folded = foldForMatch(query.trim());
  const matching = rows
    .filter(
      (row) =>
        folded === '' ||
        foldForMatch(row.name).includes(folded) ||
        foldForMatch(row.model).includes(folded),
    )
    .sort(byPlace);
  const lead =
    matching.find(
      (row) => row.model === selected && row.unavailable !== null,
    ) ?? null;
  const rest = matching.filter((row) => row !== lead);
  // While a query is typed the pinned row hides, so the first match is highlighted and Enter picks it.
  const shownPinned = folded === '' ? pinned : null;
  if (rows.length <= SHORT_LIST_MAX)
    return {
      mode: 'short',
      pinned: shownPinned,
      rows: lead === null ? rest : [lead, ...rest],
    };
  const groups = new Map<string, ModelListRow[]>();
  for (const row of [...rest].sort(
    (a, b) => providerOf(a).localeCompare(providerOf(b)) || byPlace(a, b),
  ))
    groups.set(providerOf(row), [...(groups.get(providerOf(row)) ?? []), row]);
  return {
    mode: 'search',
    pinned: shownPinned,
    lead,
    groups: [...groups].map(([provider, groupRows]) => ({
      provider,
      rows: groupRows,
    })),
  };
}
