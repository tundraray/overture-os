import { existsSync, type Dirent } from 'node:fs';
import { glob, readFile, realpath, stat } from 'node:fs/promises';
import { basename, dirname, join, relative } from 'node:path';

import type {
  ProjectFolderArgs,
  ProjectFolderValue,
} from '@overture-os/contracts';

import { ActionError, failureText } from './action-error';
import type { ActionRun } from './action-run';
import { placeInFolder, toSlashes } from './folder-path';

type Found = ProjectFolderValue<'find_files'>;

const SERVICE_FOLDERS = new Set([
  '.git',
  'node_modules',
  '__pycache__',
  '.next',
  '.turbo',
  '.cache',
  '.pnpm-store',
]);

/** `..`, a drive, a slash at the start of the mask or of a part in braces. */
const LEAVES_FOLDER = /\.\.|:|(^|[{,])[\\/]/;

const isServiceFolder = (parent: string, name: string) =>
  SERVICE_FOLDERS.has(name) || existsSync(join(parent, name, 'pyvenv.cfg'));

/**
 * Tells where a folder of the search is on the disk; `null` — a service folder, a linked one or one outside. The
 * answer is kept: the files of a folder ask for it one after another.
 */
function searchedFolders(folder: string) {
  const known = new Map<string, Promise<string | null>>();

  async function check(path: string): Promise<string | null> {
    if (path === '.') return realpath(folder);

    const parent = await find(dirname(path));
    const name = basename(path);
    if (parent === null || isServiceFolder(parent, name)) return null;

    const place = await placeInFolder(folder, path);
    const isLinked = place && relative(join(parent, name), place.full) !== '';
    return place === null || isLinked ? null : place.full;
  }

  function find(path: string): Promise<string | null> {
    const answer = known.get(path) ?? check(path);
    known.set(path, answer);
    return answer;
  }

  return find;
}

/** The found file with every link resolved; `null` — it is not a file of the folder. */
async function ownFile(
  entry: Dirent,
  { folder, path, parent }: { folder: string; path: string; parent: string },
): Promise<string | null> {
  if (entry.isFile()) return join(parent, entry.name);
  if (!entry.isSymbolicLink()) return null;

  const place = await placeInFolder(folder, path);
  return place && (await stat(place.full)).isFile() ? place.full : null;
}

function linesWith(content: string, text: string) {
  return content
    .split(/\r?\n/)
    .flatMap((line, index) =>
      line.includes(text) ? [{ line: index + 1, text: line }] : [],
    );
}

/** What the file adds to the answer; throws when the file cannot be searched. */
async function search(
  full: string,
  path: string,
  text: string,
): Promise<Found['files']> {
  if (text === '') return [{ path }];

  const content = await readFile(full);
  if (content.includes(0)) return [];

  return linesWith(content.toString(), text).map((match) => ({ path, match }));
}

/** Finds files by the mask and, when `text` is given, their lines with it; stops at the deadline. */
export async function findFiles(
  { pattern, text }: ProjectFolderArgs<'find_files'>,
  { folder, deadline, signal }: ActionRun,
): Promise<Found> {
  if (LEAVES_FOLDER.test(pattern)) {
    throw new ActionError(
      'The mask must be relative to the project folder and hold no "..".',
    );
  }

  const isOver = () => signal.aborted || Date.now() >= deadline;

  const entries = glob(pattern, {
    cwd: folder,
    withFileTypes: true,
    // Once the search is over every entry is excluded, so the walk ends.
    exclude: (entry) =>
      isOver() ||
      (entry.isDirectory() && isServiceFolder(entry.parentPath, entry.name)),
  });

  const searchedFolder = searchedFolders(folder);
  const files: Found['files'] = [];
  let incomplete = false;

  for await (const entry of entries) {
    if (isOver()) break;
    if (entry.isDirectory()) continue;

    const path = toSlashes(
      relative(folder, join(entry.parentPath, entry.name)),
    );

    try {
      const parent = await searchedFolder(dirname(path));
      if (parent === null) continue;

      const full = await ownFile(entry, { folder, path, parent });
      if (full === null) continue;

      for (const line of await search(full, path, text)) files.push(line);
    } catch (error) {
      if (failureText(error) === undefined) throw error;

      // One file that cannot be read or is already gone does not end the search.
      incomplete = true;
    }
  }

  signal.throwIfAborted();
  return { files, incomplete: incomplete || Date.now() >= deadline };
}
