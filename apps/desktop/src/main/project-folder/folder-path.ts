import { lstat, opendir, realpath } from 'node:fs/promises';
import {
  basename,
  dirname,
  isAbsolute,
  join,
  relative,
  resolve,
  sep,
} from 'node:path';
import { ActionError } from './action-error';

/** A file of the folder: `full` — with every link resolved, `path` — from the folder, its parts divided by `/`. */
export type FolderPlace = { full: string; path: string };

export const toSlashes = (path: string): string => path.replaceAll(sep, '/');

/** Whether the folder is chosen and opens now. */
export async function folderState(
  folder: string | null,
): Promise<'ready' | 'folder_not_chosen' | 'folder_unavailable'> {
  if (folder === null) return 'folder_not_chosen';
  try {
    await (await opendir(folder)).close();
    return 'ready';
  } catch {
    return 'folder_unavailable';
  }
}

export function contains(folder: string, target: string): boolean {
  const path = relative(folder, target);
  return path !== '..' && !path.startsWith(`..${sep}`) && !isAbsolute(path);
}

const missing = (error: unknown) =>
  (error as NodeJS.ErrnoException).code === 'ENOENT';

/** Where the target is, or will be once created; `null` — behind a link that leads nowhere, and a write follows it. */
async function realTarget(target: string): Promise<string | null> {
  try {
    return await realpath(target);
  } catch (error) {
    if (!missing(error)) throw error;
  }
  const isDeadLink = await lstat(target).then(
    () => true,
    (error: unknown) => {
      if (missing(error)) return false;
      throw error;
    },
  );
  if (isDeadLink) return null;
  const parent = await realTarget(dirname(target));
  return parent === null ? null : join(parent, basename(target));
}

/** The file by its path from the folder or a full one; `null` — it is not in the folder. */
export async function placeInFolder(
  folder: string,
  path: string,
): Promise<FolderPlace | null> {
  const realFolder = await realpath(folder);
  const target = resolve(folder, path);
  // Decided before the disk is touched: the path may name another computer.
  const root = [folder, realFolder].find((from) => contains(from, target));
  if (root === undefined) return null;
  const full = await realTarget(target);
  if (full === null || !contains(realFolder, full)) return null;
  return { full, path: toSlashes(relative(root, target)) };
}

export async function requireInFolder(
  folder: string,
  path: string,
): Promise<FolderPlace> {
  const place = await placeInFolder(folder, path);
  if (place === null)
    throw new ActionError('The path leads out of the project folder.');
  return place;
}
