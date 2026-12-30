import { existsSync } from 'node:fs';
import { readFile, realpath, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { delimiter, dirname, isAbsolute, join, resolve } from 'node:path';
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
    GIT_NO_LAZY_FETCH: '1',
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
      // The path of git is a file, so no hook is found under it.
      env: gitEnvironment({ ...settings, 'core.hooksPath': git }),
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

/** A setting of the repository: the file it is in and what `git config` lists of it. */
type OwnSetting = { file: string; line: string };

/** Lists the settings the repository brings; the employee's own ones are left out. */
async function repositorySettings(
  git: string,
  args: readonly string[],
  run: ActionRun,
): Promise<OwnSetting[]> {
  const { exitCode, stdout } = await runGit(
    git,
    // Given here, the working folder is not taken from the settings.
    [
      '--work-tree=.',
      'config',
      '--null',
      '--show-scope',
      '--show-origin',
      ...args,
    ],
    {},
    run,
  );
  // 1 — there is no such setting at all.
  if (exitCode !== 0 && exitCode !== 1) throw gitFailure(exitCode);
  let listed: string[];
  try {
    listed = new TextDecoder('utf-8', { fatal: true })
      .decode(stdout)
      .split('\0');
  } catch (cause) {
    throw new ActionError(
      'The settings of the repository are not UTF-8 text.',
      {
        cause,
      },
    );
  }
  const own: OwnSetting[] = [];
  for (let index = 0; index + 2 < listed.length; index += 3) {
    const [scope = '', origin = '', line = ''] = listed.slice(index, index + 3);
    if (scope !== 'system' && scope !== 'global')
      own.push({ file: origin.replace(/^file:/, ''), line });
  }
  return own;
}

/** A path on another computer, or one from the folder of git itself, which may turn into such a path. */
const NETWORK_PATH = /^(:\(optional\))?(%\(prefix\)|[\\/]([\\/]|\?\?))/;

/** The settings with a path that git opens while it reads the changes. */
const PATH_SETTINGS = String.raw`^(include\.path|includeif\..*\.path|core\.(worktree|excludesfile|attributesfile)|diff\.orderfile|fetch\.bundleuri)$`;

/** The text of a file of git, empty when there is no such file. */
async function gitFile(...path: string[]): Promise<string> {
  const file = join(...path);
  return (await stat(file).catch(() => null))?.isFile()
    ? readFile(file, 'utf8')
    : '';
}

/** Whether the files by which git looks for the repository, from the folder up, name another computer. */
async function isRepositoryRemote(folder: string): Promise<boolean> {
  let place = await realpath(folder);
  for (;;) {
    const pointer = /^gitdir: ([^\r\n]+)/.exec(
      await gitFile(place, '.git'),
    )?.[1];
    if (pointer !== undefined && NETWORK_PATH.test(pointer)) return true;
    const repository = resolve(place, pointer ?? '.git');
    // A place Node cannot see is spelled in a way that git may read differently.
    if (pointer !== undefined && !existsSync(repository)) return true;
    for (const directory of [place, repository])
      if (NETWORK_PATH.test(await gitFile(directory, 'commondir'))) return true;
    if (place === dirname(place)) return false;
    place = dirname(place);
  }
}

/** Whether the repository borrows objects from another computer, or through a chain that is not followed here. */
async function areObjectsRemote(objects: string): Promise<boolean> {
  const stores = (await gitFile(objects, 'info/alternates'))
    .split('\n')
    .filter((line) => line !== '' && !line.startsWith('#'));
  return stores.some((store) => {
    if (NETWORK_PATH.test(store)) return true;
    const place = resolve(objects, store);
    return !existsSync(place) || existsSync(join(place, 'info/alternates'));
  });
}

const networkFailure = () =>
  new ActionError(
    'Git could not read the changes: the repository refers to a network folder or to a missing one.',
  );

/** A longer chain of files is not a usual repository. */
const SETTINGS_FILES_LIMIT = 10;

/** Whether the settings name another computer; every file they include is checked before the next one is opened. */
async function areSettingsRemote(
  git: string,
  run: ActionRun,
): Promise<boolean> {
  // The first reading finds the repository's own files by itself.
  const readings: string[][] = [[]];
  for (const from of readings) {
    if (readings.length > SETTINGS_FILES_LIMIT) return true;
    const settings = await repositorySettings(
      git,
      [...from, '--no-includes', '--get-regexp', PATH_SETTINGS],
      run,
    );
    for (const { file, line } of settings) {
      const [key = '', value = ''] = line.split('\n');
      if (NETWORK_PATH.test(value)) return true;
      if (!key.startsWith('include')) continue;
      const path = value.replace(/^~(?=[\\/])/, process.env.HOME ?? homedir());
      readings.push([
        '--file',
        isAbsolute(path) ? path : `${dirname(file)}/${path}`,
      ]);
    }
  }
  return false;
}

/** Turns off the watcher of files and every filter the repository brings; the employee's own filters stay. */
async function safeSettings(git: string, run: ActionRun): Promise<Settings> {
  const filters = await repositorySettings(
    git,
    ['--name-only', '--get-regexp', String.raw`^filter\..*\.(clean|process)$`],
    run,
  );
  const settings: Settings = { 'core.fsmonitor': 'false' };
  for (const { line: key } of filters) {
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
  // In this order: each check reads only what the ones before it have allowed.
  if (
    (await isRepositoryRemote(run.folder)) ||
    (await areSettingsRemote(git, run))
  )
    throw networkFailure();
  const place = await runGit(
    git,
    ['rev-parse', '--show-prefix', '--git-path', 'objects'],
    {},
    run,
  );
  if (place.stderr.includes('not a git repository'))
    return { repository: false };
  if (place.exitCode !== 0) throw gitFailure(place.exitCode);
  const [prefix = '', objects = ''] = place.stdout.toString().split(/\r?\n/);
  if (await areObjectsRemote(resolve(run.folder, objects)))
    throw networkFailure();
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
  const files = readStatus(stdout.toString(), prefix);
  return {
    repository: true,
    files: files.slice(0, CHANGES_LIMIT),
    more: Math.max(0, files.length - CHANGES_LIMIT),
  };
}
