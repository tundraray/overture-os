import { readFile, realpath, stat } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import type { Settings } from './protocol';

const isWindows = process.platform === 'win32';

/**
 * The repository whose decision Codex applies to the folder: for a worktree of git it is the main one, and the root of
 * the worktree itself does not count.
 */
async function trustedRepository(folder: string): Promise<string | undefined> {
  const mark = join(folder, '.git');
  const found = await stat(mark).catch(() => undefined);
  if (!found) {
    const parent = dirname(folder);
    return parent === folder ? undefined : trustedRepository(parent);
  }
  if (found.isDirectory()) return folder;
  const target = /^gitdir:\s*(.+)/.exec(await readFile(mark, 'utf8'))?.[1];
  if (target === undefined) return undefined;
  const worktrees = dirname(resolve(folder, target.trim()));
  return basename(worktrees) === 'worktrees'
    ? dirname(dirname(worktrees))
    : undefined;
}

/** Every folder whose decision Codex applies to this one. */
export async function trustPlaces(folder: string): Promise<string[]> {
  const real = await realpath(folder);
  const repository = await trustedRepository(real);
  return [folder, real, ...(repository === undefined ? [] : [repository])];
}

/** Codex writes the paths of Windows in small letters, a person as he likes. */
function pathKey(path: string): string {
  const whole = resolve(path.replace(/^\\\\\?\\/, ''));
  return isWindows ? whole.toLowerCase() : whole;
}

/** What `thread/start` gets besides the folder. */
export type TrustSettings = {
  projects?: Record<string, { trust_level: 'untrusted' }>;
  approvalPolicy?: 'on-request';
};

const WRITES = ['workspace-write', 'danger-full-access'];

/**
 * Keeps Codex from writing down trust in a folder the user has not decided on, and from taking the folder's own
 * settings; what the user allowed stays as it is. `places` — the folders a decision counts for, the folder first.
 */
export function trustSettings(
  settings: Settings,
  places: readonly string[],
): TrustSettings {
  const keys = new Set(places.map(pathKey));
  const isDecided = Object.entries(settings.projects ?? {}).some(
    ([path, { trust_level: level }]) =>
      level != null && keys.has(pathKey(path)),
  );
  if (isDecided) return {};
  // Codex writes trust down only when the user's settings allow writing. Without them "untrusted" would allow it.
  const mayWrite =
    WRITES.includes(settings.sandbox_mode ?? '') ||
    settings.default_permissions != null;
  if (!mayWrite) return {};
  return {
    // Codex finds the folder only by its path as the system writes it.
    projects: { [resolve(places[0])]: { trust_level: 'untrusted' } },
    // The program's own default; for an untrusted folder it would take another one.
    ...(settings.approval_policy == null && { approvalPolicy: 'on-request' }),
  };
}
