import { sql, type SQL } from 'drizzle-orm';
import { customType, timestamp, type AnyPgColumn } from 'drizzle-orm/pg-core';

export const createdAt = () =>
  timestamp('created_at', { withTimezone: true }).notNull().defaultNow();

/**
 * A notepad document's time in milliseconds: it passes through a JS `Date` unchanged, so `updated_at` read by a
 * tool matches the row in the guarded write (`DocumentsRepository.touch`).
 */
export const documentTime = (name: string) =>
  timestamp(name, { withTimezone: true, precision: 3 }).notNull().defaultNow();

/**
 * A text as Postgres can take it, without U+0000. A raw `sql` parameter with text from outside goes through it: no
 * column type cleans that one.
 */
export const storableText = (text: string): string =>
  text.replaceAll('\u0000', '');

/**
 * Whether a JSON value holds U+0000 in any text or key. Input that is refused, not cleaned, is checked with it: a
 * request and an imported file. It walks without recursion, for their nesting has no limit.
 */
export function holdsNul(value: unknown): boolean {
  const pending = [value];
  while (pending.length > 0) {
    const next = pending.pop();
    if (typeof next === 'string' && next.includes('\u0000')) return true;
    if (typeof next === 'object' && next !== null)
      for (const [key, nested] of Object.entries(next))
        pending.push(key, nested);
  }
  return false;
}

/**
 * `text` for text from outside (a model, a tool, a user): Postgres refuses U+0000, so it is left out of the write.
 * A lone surrogate half needs nothing here: the driver's UTF-8 encoding writes it as U+FFFD.
 */
export const externalText = customType<{ data: string; driverData: string }>({
  dataType: () => 'text',
  toDriver: storableText,
});

/**
 * A value as JSON text Postgres can take: in every string and key U+0000 is left out and a lone surrogate half becomes
 * U+FFFD, for `jsonb` refuses both. `JSON.stringify` escapes only the lone halves, never a whole pair. Every escape of
 * the JSON text is matched whole, so an escaped backslash followed by the letters `u0000` or `ud83d` stays. A raw
 * `sql` parameter cast to `jsonb` goes through it: no column type cleans that one.
 */
export const storableJson = (value: unknown): string =>
  JSON.stringify(value).replaceAll(
    /\\(?:u0000|(ud[89a-f][0-9a-f]{2})|.)/g,
    (escape, loneSurrogate?: string) => {
      if (loneSurrogate !== undefined) return '\uFFFD';
      return escape === '\\u0000' ? '' : escape;
    },
  );

/** The type of every `jsonb` column: the write goes through {@link storableJson}. */
export const externalJsonb = customType<{ data: unknown; driverData: unknown }>(
  { dataType: () => 'jsonb', toDriver: storableJson },
);

/** SQL string literal of a code constant (enum value). */
export const literal = (value: string): SQL =>
  sql.raw(`'${value.replaceAll("'", "''")}'`);

/** `column IN (...)` over the values of a contract enum. */
export const isOneOf = (column: AnyPgColumn, values: readonly string[]): SQL =>
  sql`${column} in (${sql.join(values.map(literal), sql`, `)})`;

/** `column BETWEEN min AND max` over code constants. */
export const isWithin = (column: AnyPgColumn, min: number, max: number): SQL =>
  sql`${column} between ${sql.raw(String(min))} and ${sql.raw(String(max))}`;

/**
 * The text a search reads: its first 100 000 characters (conversation-search KD-3). The limit is a SQL
 * literal, not a parameter, so a query reads the same expression its index is built on.
 */
export const searchedText = (text: AnyPgColumn | SQL): SQL =>
  sql`left(${text}, 100000)`;

/** The text search configuration of every search index and query (KD-2), as a SQL literal. */
export const SEARCH_CONFIG = sql.raw(`'russian'::regconfig`);

/** The words of a searched text; every search index and query is built on this one expression. */
export const searchVector = (text: AnyPgColumn | SQL): SQL =>
  sql`to_tsvector(${SEARCH_CONFIG}, ${searchedText(text)})`;
