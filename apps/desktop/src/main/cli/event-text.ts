import { isAbsolute, relative } from 'node:path';
import { contains, toSlashes } from '../project-folder/folder-path';

const TEXT_LIMIT_BYTES = 512 * 1024;

/** The last 512 KB of a text for an event; `cut` — the beginning is left out. */
export function lastPart(text: string): { text: string; cut: boolean } {
  const bytes = Buffer.from(text);
  if (bytes.length <= TEXT_LIMIT_BYTES) return { text, cut: false };
  let start = bytes.length - TEXT_LIMIT_BYTES;
  // A character of several bytes is not cut in the middle.
  while ((bytes[start] & 0xc0) === 0x80) start++;
  return { text: bytes.toString('utf8', start), cut: true };
}

/** A path as the feed shows it: from the conversation's folder inside it, whole outside. */
export const shownPath = (folder: string, path: string): string =>
  isAbsolute(path) && contains(folder, path)
    ? toSlashes(relative(folder, path)) || '.'
    : path;
