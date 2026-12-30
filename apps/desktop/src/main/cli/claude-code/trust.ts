import { readFile, realpath, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import type { SettingSource } from '@anthropic-ai/claude-agent-sdk';
import { z } from 'zod';

/** Of the program's own file only the marks of trust are read. */
const TrustSchema = z.object({
  projects: z.record(
    z.string(),
    z.object({ hasTrustDialogAccepted: z.boolean().optional() }),
  ),
});

/** A path as the program writes it: straight slashes and a capital letter of the drive. */
const keyOf = (path: string): string =>
  path
    .replaceAll('\\', '/')
    .replace(/^[a-z]:/, (drive) => drive.toUpperCase())
    .normalize('NFC');

function withParents(folder: string): string[] {
  const parent = dirname(folder);
  return parent === folder ? [folder] : [folder, ...withParents(parent)];
}

const readLine = async (file: string): Promise<string> =>
  (await readFile(file, 'utf8')).trim();

/**
 * The main repository of a worktree by its `.git` file; `null` — the file belongs to no worktree. The repository must
 * name the worktree too: otherwise any folder could borrow the trust of another by a `.git` file of its own.
 */
async function mainRepository(gitFile: string): Promise<string | null> {
  try {
    const link = /^gitdir:\s*(.+)$/.exec(await readLine(gitFile))?.[1];
    if (link === undefined) return null;
    const own = await realpath(resolve(dirname(gitFile), link));
    const common = await realpath(
      resolve(own, await readLine(join(own, 'commondir'))),
    );
    const named = await realpath(
      resolve(own, await readLine(join(own, 'gitdir'))),
    );
    return basename(common) === '.git' &&
      dirname(own) === join(common, 'worktrees') &&
      named === gitFile
      ? dirname(common)
      : null;
  } catch {
    return null;
  }
}

/** The folders whose mark of trust counts for this one. */
async function trustedBy(folder: string): Promise<string[]> {
  const parents = withParents(folder);
  for (const parent of parents) {
    const git = join(parent, '.git');
    const info = await stat(git).catch(() => undefined);
    if (info === undefined) continue;
    const main = info.isFile() ? await mainRepository(git) : null;
    return [main ?? parent];
  }
  return parents;
}

/**
 * Whose settings the program loads. Those of the folder work only after the user has confirmed trust in it in the
 * terminal; a file that is not read confirms nothing.
 */
export async function settingSources(
  folder: string,
  env: NodeJS.ProcessEnv,
): Promise<SettingSource[]> {
  const file = join(env.CLAUDE_CONFIG_DIR || homedir(), '.claude.json');
  try {
    const { projects } = TrustSchema.parse(
      JSON.parse(await readFile(file, 'utf8')),
    );
    const marks = new Map(
      Object.entries(projects).map(([path, mark]) => [
        keyOf(path),
        mark.hasTrustDialogAccepted === true,
      ]),
    );
    const places = await trustedBy(await realpath(folder));
    if (places.some((place) => marks.get(keyOf(place)) === true))
      return ['user', 'project', 'local'];
  } catch {
    // Neither the file nor its error is told: it holds the user's account.
  }
  return ['user'];
}
