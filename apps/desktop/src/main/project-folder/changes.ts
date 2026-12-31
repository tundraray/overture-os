import type { ChangedFile, ProjectFolderValue } from '@overture-os/contracts';

import { findOnPath } from '../find-program';

import { ActionError } from './action-error';
import type { ActionRun } from './action-run';
import { runProcess } from './process';

/** The installed git by its full path. */
export const findGit = (): Promise<string | undefined> =>
  findOnPath([process.platform === 'win32' ? 'git.exe' : 'git']);

async function runGit(
  git: string,
  args: readonly string[],
  run: ActionRun,
): Promise<{ exitCode: number | null; stdout: Buffer; stderr: string }> {
  const printed = { stdout: [] as Buffer[], stderr: [] as Buffer[] };

  const { exitCode, timedOut } = await runProcess(
    {
      file: git,
      args,
      env: { ...process.env, LC_ALL: 'C', GIT_OPTIONAL_LOCKS: '0' },
      onOutput: (chunk, from) => printed[from].push(chunk),
    },
    run,
  );

  if (timedOut) throw new ActionError('Git did not answer in time.');

  return {
    exitCode,
    stdout: Buffer.concat(printed.stdout),
    stderr: Buffer.concat(printed.stderr).toString(),
  };
}

const gitFailure = (exitCode: number | null) =>
  new ActionError(`Git could not read the changes: exit code ${exitCode}.`);

const CONFLICTS = new Set(['DD', 'AA']);

function statusOf(state: string): Exclude<ChangedFile['status'], 'renamed'> {
  if (state.includes('U') || CONFLICTS.has(state)) return 'modified';
  if (state.includes('D')) return 'deleted';

  return /[?AC]/.test(state) ? 'added' : 'modified';
}

/** Reads `git status --porcelain -z`: its paths start from the repository, the answer's from the folder. */
function readStatus(status: string, prefix: string): ChangedFile[] {
  const files = new Map<string, ChangedFile>();
  const records = status.split('\0').values();
  const ownPath = (path: string) => path.slice(prefix.length);

  for (const record of records) {
    if (record === '') continue;

    const state = record.slice(0, 2);
    const path = ownPath(record.slice(3));
    // The previous path of a renamed and of a copied file is a record of its own.
    const from = /[RC]/.test(state) ? records.next().value : undefined;
    // Another repository inside the folder.
    if (path.endsWith('/')) continue;
    if (from !== undefined && state.includes('R') && !state.includes('D')) {
      files.set(path, { path, status: 'renamed', from: ownPath(from) });
    }
    // A file taken out of git that still lies in the folder comes twice.
    else {
      files.set(path, {
        path,
        status: files.has(path) ? 'modified' : statusOf(state),
      });
    }
  }

  return [...files.values()];
}

/** The uncommitted changes of the folder. */
export async function listChanges(
  git: string,
  run: ActionRun,
): Promise<ProjectFolderValue<'list_changes'>> {
  const place = await runGit(git, ['rev-parse', '--show-prefix'], run);
  if (place.stderr.includes('not a git repository')) {
    return { repository: false };
  }
  if (place.exitCode !== 0) throw gitFailure(place.exitCode);

  const [prefix = ''] = place.stdout.toString().split(/\r?\n/);

  const { exitCode, stdout } = await runGit(
    git,
    [
      'status',
      '--porcelain=v1',
      '-z',
      '--untracked-files=all',
      '--ignore-submodules=all',
      '--find-renames',
      '--',
      '.',
    ],
    run,
  );

  if (exitCode !== 0) throw gitFailure(exitCode);

  return { repository: true, files: readStatus(stdout.toString(), prefix) };
}
