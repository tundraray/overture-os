import { realpath, stat } from 'node:fs/promises';
import { delimiter, isAbsolute, join } from 'node:path';
import type { ChangedFile, ProjectFolderValue } from '@overture-os/contracts';
import { ActionError } from './action-error';
import type { ActionRun } from './action-run';
import { contains } from './folder-path';
import { runProcess } from './process';

const CHANGES_LIMIT = 200;

/** The installed git by its full path; one that lies in the project folder does not count. */
export async function findGit(
  folder: string | null,
): Promise<string | undefined> {
  const project = folder === null ? [] : [folder, await realpath(folder)];
  const name = process.platform === 'win32' ? 'git.exe' : 'git';
  for (const entry of (process.env.PATH ?? '').split(delimiter)) {
    const directory = entry.replaceAll('"', '');
    if (!isAbsolute(directory)) continue;
    const file = join(directory, name);
    const isFile = await stat(file).then(
      (info) => info.isFile(),
      () => false,
    );
    if (!isFile) continue;
    const places = [file, await realpath(file)];
    if (!project.some((own) => places.some((place) => contains(own, place))))
      return file;
  }
  return undefined;
}

type Settings = Record<string, string>;

/** Settings in the environment win over the repository's; a command line cannot name a filter with `=`. */
function gitEnvironment(settings: Settings): NodeJS.ProcessEnv {
  const entries = Object.entries(settings);
  return {
    ...process.env,
    LC_ALL: 'C',
    GIT_OPTIONAL_LOCKS: '0',
    // No protocol has this name, so git never leaves the computer for missing objects.
    GIT_ALLOW_PROTOCOL: 'none',
    GIT_CONFIG_COUNT: String(entries.length),
    ...Object.fromEntries(
      entries.flatMap(([key, value], index) => [
        [`GIT_CONFIG_KEY_${index}`, key],
        [`GIT_CONFIG_VALUE_${index}`, value],
      ]),
    ),
  };
}

async function runGit(
  git: string,
  args: readonly string[],
  settings: Settings,
  run: ActionRun,
): Promise<{ exitCode: number | null; stdout: Buffer; stderr: string }> {
  const printed = { stdout: [] as Buffer[], stderr: [] as Buffer[] };
  const { exitCode, timedOut } = await runProcess(
    {
      file: git,
      args,
      env: gitEnvironment(settings),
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

/** Turns off the watcher of files and every filter the repository brings; the employee's own filters stay. */
async function safeSettings(git: string, run: ActionRun): Promise<Settings> {
  const { exitCode, stdout } = await runGit(
    git,
    [
      'config',
      '--null',
      '--show-scope',
      '--name-only',
      '--get-regexp',
      String.raw`^filter\..*\.(clean|process)$`,
    ],
    {},
    run,
  );
  // 1 — there is no filter at all.
  if (exitCode !== 0 && exitCode !== 1) throw gitFailure(exitCode);
  let listed: string[];
  try {
    listed = new TextDecoder('utf-8', { fatal: true })
      .decode(stdout)
      .split('\0');
  } catch (cause) {
    throw new ActionError('Git names a filter that cannot be turned off.', {
      cause,
    });
  }
  const settings: Settings = { 'core.fsmonitor': 'false' };
  for (let index = 0; index + 1 < listed.length; index += 2) {
    const [scope = '', key = ''] = listed.slice(index, index + 2);
    if (scope === 'system' || scope === 'global') continue;
    const filter = key.slice(0, key.lastIndexOf('.'));
    settings[`${filter}.clean`] = '';
    settings[`${filter}.process`] = '';
    settings[`${filter}.required`] = 'false';
  }
  return settings;
}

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
    if (from !== undefined && state.includes('R') && !state.includes('D'))
      files.set(path, { path, status: 'renamed', from: ownPath(from) });
    // A file taken out of git that still lies in the folder comes twice.
    else
      files.set(path, {
        path,
        status: files.has(path) ? 'modified' : statusOf(state),
      });
  }
  return [...files.values()];
}

/** The uncommitted changes of the folder. Reading them starts nothing the folder brings and stays off the network. */
export async function listChanges(
  git: string,
  run: ActionRun,
): Promise<ProjectFolderValue<'list_changes'>> {
  const place = await runGit(git, ['rev-parse', '--show-prefix'], {}, run);
  if (place.stderr.includes('not a git repository'))
    return { repository: false };
  if (place.exitCode !== 0) throw gitFailure(place.exitCode);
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
    await safeSettings(git, run),
    run,
  );
  if (exitCode !== 0) throw gitFailure(exitCode);
  const prefix = place.stdout.toString().replace(/\r?\n$/, '');
  const files = readStatus(stdout.toString(), prefix);
  return {
    repository: true,
    files: files.slice(0, CHANGES_LIMIT),
    more: Math.max(0, files.length - CHANGES_LIMIT),
  };
}
