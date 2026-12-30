import { dirname, join } from 'node:path';
import { findOnPath, isFile } from '../find-program';
import { runProcess } from '../project-folder/process';
import { outputTail } from '../project-folder/program-output';
import type { CliProgram, CliRun } from './adapter';
import { openProgram } from './process-tree';

const VERSION_MS = 15_000;

/** `cli` — ready to launch once; `stop` ends all it has started. */
export type FoundCli =
  | { status: 'missing' | 'failed' }
  | { status: 'older'; version: string }
  | {
      status: 'found';
      version: string;
      cli: { run: CliRun; stop: () => Promise<void> };
    };

/** `null` — a `.cmd` of npm without the program beside it. */
async function locate(
  { name, npm, installerFolder }: CliProgram,
  folder: string,
): Promise<string | null | undefined> {
  const isWindows = process.platform === 'win32';
  const file = isWindows ? `${name}.exe` : name;
  const found = await findOnPath(
    isWindows ? [file, `${name}.cmd`] : [file],
    folder,
  );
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
  logger,
}: CliRun): Promise<string | undefined> {
  const output = outputTail();
  await runProcess(
    {
      file,
      args: ['--version'],
      env,
      onOutput: (chunk, from) => from === 'stdout' && output.add(chunk),
    },
    {
      folder,
      deadline: Date.now() + VERSION_MS,
      signal: new AbortController().signal,
      logger,
    },
  );
  return /\d+\.\d+\.\d+/.exec(output.read().toString())?.[0];
}

/** Finds the program for the folder, which itself is not searched, and asks its version. */
export async function findCli(
  program: CliProgram,
  folder: string,
  logger: CliRun['logger'],
): Promise<FoundCli> {
  const file = await locate(program, folder);
  if (file === undefined) return { status: 'missing' };
  if (file === null) return { status: 'failed' };
  const cli = openProgram(file, folder, logger);
  const version = await readVersion(cli.run);
  if (version === undefined) return { status: 'failed' };
  return isOlder(version, program.minVersion)
    ? { status: 'older', version }
    : { status: 'found', version, cli };
}
