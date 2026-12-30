/**
 * An `agents` message a row value reads as: the yes/no of a boolean, a code run's class in words, a task card's action
 * and its chat agent.
 */
export type RowValueKey =
  | 'values.yes'
  | 'values.no'
  | 'runCode.class.read'
  | 'runCode.class.write'
  | 'taskCard.delete'
  | 'taskCard.deleteActivity'
  | 'taskCard.delegate'
  | 'taskCard.chatAgent';

/**
 * A value as a row shows it: plain text, a path or a command in the monospace style, a word of the page's language
 * that `ValueRows` translates, or the rows of a nested object or list; none of an empty one.
 */
export type RowValue =
  | { kind: 'text' | 'code'; text: string }
  | { kind: 'message'; key: RowValueKey }
  | { kind: 'rows'; rows: ValueRow[] };

export const EMPTY = '—';

/** One value of an arguments or result object at `path`, as the user reads it; the items of a list are numbered. */
function formatValue(value: unknown, labels: Labels, path: string): RowValue {
  if (value === null || value === undefined || value === '')
    return { kind: 'text', text: EMPTY };
  if (typeof value === 'boolean')
    return { kind: 'message', key: value ? 'values.yes' : 'values.no' };
  if (Array.isArray(value))
    return {
      kind: 'rows',
      rows: value.map((item: unknown, index) => ({
        key: String(index),
        label: String(index + 1),
        value: formatValue(item, labels, path),
      })),
    };
  if (typeof value === 'object')
    return { kind: 'rows', rows: objectRows(value, labels, `${path}.`) };
  if (typeof value === 'string') return { kind: 'text', text: value };
  return {
    kind: 'text',
    text:
      typeof value === 'number' || typeof value === 'bigint'
        ? String(value)
        : EMPTY,
  };
}

export type ValueRow = { key: string; label: string; value: RowValue };

/** Labels by the dotted path of an argument, without list indexes: `message.to`. */
type Labels = Readonly<Record<string, string>>;

/** The label of the argument at `path`: its entry in `labels`, or `name`. */
const labelOf = (labels: Labels, path: string, name: string): string =>
  (Object.hasOwn(labels, path) ? labels[path] : undefined) ?? name;

function objectRows(value: object, labels: Labels, prefix: string): ValueRow[] {
  return Object.entries(value).map(([key, item]: [string, unknown]) => {
    const path = `${prefix}${key}`;
    return {
      key,
      label: labelOf(labels, path, key),
      value: formatValue(item, labels, path),
    };
  });
}

/**
 * Rows «label — value» of an object, one per key in the order sent, with the rows of a nested object or list inside
 * its row; the label is the argument's entry in `labels`, or its key. An object without keys has no rows. Null when
 * `value` is not an object: it is then shown as it is.
 */
export function valueRows(
  value: unknown,
  labels: Labels = {},
): ValueRow[] | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value))
    return null;
  return objectRows(value, labels, '');
}

/** The rows of a flat object with keys — one whose values are not objects or arrays; null for anything else. */
export function flatRows(value: unknown): ValueRow[] | null {
  const rows = valueRows(value);
  return rows === null ||
    rows.length === 0 ||
    rows.some((row) => row.value.kind === 'rows')
    ? null
    : rows;
}
