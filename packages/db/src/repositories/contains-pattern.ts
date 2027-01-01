import { storableText } from '../schema/helpers';

/**
 * The `ilike` pattern of a text containing `fragment`: its `%`, `_` and `\` are literal characters, not
 * wildcards.
 */
export const containsPattern = (fragment: string): string =>
  `%${storableText(fragment).replaceAll(/[\\%_]/g, '\\$&')}%`;
