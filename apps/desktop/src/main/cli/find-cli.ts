import { execFile } from 'node:child_process';
import { dirname, join } from 'node:path';
import { promisify } from 'node:util';

import { findOnPath, isFile } from '../find-program';

import type { CliProgram, CliRun } from './adapter';
import { openProgram } from './process-tree';

/** `cli` — ready to launch once; `stop` ends all it has started. */
export type FoundCli =
  | { status: 'missing' | 'failed' }
  | { status: 'older'; version: string; supported: string }
  | {
      status: 'found';
      version: string;
      cli: { run: CliRun; stop: () => Promise<void> };
    };

/** `null` — a `.cmd` of npm without the program beside it. */
async function locate({
  name,
  npm,
  installerFolder,
}: CliProgram): Promise<string | null | undefined> {
  const isWindows = process.platform === 'win32';
  const file = isWindows ? `${name}.exe` : name;
  const found = await findOnPath(isWindows ? [file, `${name}.cmd`] : [file]);
  if (found?.endsWith('.cmd')) {
    const program = join(dirname(found), ...npm);
    return (await isFile(program)) ? program : null;
  }
  if (found !== undefined || installerFolder === undefined) return found;

  const installed = join(installerFolder, file);
  return (await isFile(installed)) ? installed : undefined;
}

function isOlder(version: string, than: string): boolean {
  const [mine, least] = [version, than].map((text) =>
    text.split('.').map(Number),
  );

  const at = least.findIndex((part, index) => part !== mine[index]);
  return at !== -1 && mine[at] < least[at];
}

async function readVersion({
  file,
  folder,
  env,
}: CliRun): Promise<string | undefined> {
  const { stdout } = await promisify(execFile)(file, ['--version'], {
    cwd: folder,
    env,
    windowsHide: true,
  });

  return /\d+\.\d+\.\d+/.exec(stdout)?.[0];
}

/** Finds the program, to be launched in the folder, and asks its version. */
export async function findCli(
  program: CliProgram,
  folder: string,
  logger: CliRun['logger'],
): Promise<FoundCli> {
  const file = await locate(program);
  if (file === undefined) return { status: 'missing' };
  if (file === null) return { status: 'failed' };

  const cli = openProgram(file, folder, logger);
  const version = await readVersion(cli.run);
  if (version === undefined) return { status: 'failed' };

  const { minVersion } = program;
  return minVersion !== undefined && isOlder(version, minVersion)
    ? { status: 'older', version, supported: minVersion }
    : { status: 'found', version, cli };
}
