/**
 * A code, reason or name from the server names a message only when the catalogue table holds it. `table` is a part of
 * an area's English file, whose keys every language shares, or of the page's messages.
 */
export const hasMessage = <T extends object>(
  table: T,
  key: string | null | undefined,
): key is Extract<keyof T, string> =>
  typeof key === 'string' && Object.hasOwn(table, key);
