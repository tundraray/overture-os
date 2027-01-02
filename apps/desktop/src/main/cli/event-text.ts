import { isAbsolute, relative } from 'node:path';

import { contains, toSlashes } from '../project-folder/folder-path';

/** The server takes a body of 8 MB; a larger one would end the turn. */
export const TEXT_LIMIT_BYTES = 512 * 1024;

/**
 * The last part of a text for an event, 512 KB unless the limit is lower, without zero characters, which no database
 * takes; `cut` — the beginning is left out.
 */
export function textPart(
  whole: string,
  limit = TEXT_LIMIT_BYTES,
): { text: string; cut: boolean } {
  const text = whole.replaceAll('\0', '');
  const bytes = Buffer.from(text);
  if (bytes.length <= limit) return { text, cut: false };

  let start = bytes.length - limit;
  // A character of several bytes is not cut in the middle.
  while ((bytes[start] & 0xc0) === 0x80) start++;
  return { text: bytes.toString('utf8', start), cut: true };
}

export const shown = (text: string): string => textPart(text).text;

/** A value with every text and key in it as an event carries them. */
export const shownValue = <T>(value: T): T =>
  JSON.parse(
    JSON.stringify(value, (_key, inner: unknown) => {
      if (typeof inner === 'string') return shown(inner);
      if (typeof inner !== 'object' || inner === null || Array.isArray(inner)) {
        return inner;
      }

      return Object.fromEntries(
        Object.entries(inner).map(([key, nested]) => [shown(key), nested]),
      );
    }),
  );

/** Whether a text or a key inside the value has a zero character. */
export const holdsZero = (value: unknown): boolean =>
  typeof value === 'object' && value !== null
    ? Object.entries(value).flat().some(holdsZero)
    : typeof value === 'string' && value.includes('\0');

export const clipped = (text: string, limit: number): string =>
  text.length <= limit ? text : `${text.slice(0, limit - 1)}…`;

/** An option of a form; an answer names the option by this label. */
export const optionLabel = (label: string) => clipped(label, 80);

/** A path as the feed shows it: from the conversation's folder inside it, whole outside. */
export const shownPath = (folder: string, path: string): string =>
  isAbsolute(path) && contains(folder, path)
    ? toSlashes(relative(folder, path)) || '.'
    : path;
