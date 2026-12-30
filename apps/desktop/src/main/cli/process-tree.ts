import {
  execFile,
  spawn,
  type ChildProcessWithoutNullStreams,
} from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import { promisify } from 'node:util';
import type { Logger } from '@overture-os/common';
import { isRunning, stopTree, systemProgram } from '../project-folder/process';
import type { CliRun } from './adapter';
import { cliEnvironment } from './environment';

const isWindows = process.platform === 'win32';
/** How long the program may take to leave after its input is closed. */
const LEAVE_MS = 2000;
/** How long the whole tree may take to end: a busy computer needs many seconds to list its processes once. */
const END_MS = 45_000;

/** `startedAt` in milliseconds since 1970: a number given to another process later has another time. */
type Process = { pid: number; parent: number; startedAt: number };

const WINDOWS_LIST =
  'Get-CimInstance Win32_Process | Where-Object CreationDate | ForEach-Object { "$($_.ProcessId) $($_.ParentProcessId) $(([DateTimeOffset]$_.CreationDate).ToUnixTimeMilliseconds())" }';

async function listProcesses(signal: AbortSignal): Promise<Process[]> {
  const [file, args] = isWindows
    ? [
        systemProgram('WindowsPowerShell\\v1.0\\powershell.exe'),
        ['-NoProfile', '-NonInteractive', '-Command', WINDOWS_LIST],
      ]
    : ['ps', ['-A', '-o', 'pid=,ppid=,lstart=']];
  const { stdout } = await promisify(execFile)(file, args, {
    windowsHide: true,
    signal,
    maxBuffer: 16 * 1024 * 1024,
    env: { ...process.env, LC_ALL: 'C' },
  });
  return stdout.split(/\r?\n/).flatMap((line) => {
    const [, pid, parent, started] =
      /^\s*(\d+)\s+(\d+)\s+(.+)$/.exec(line) ?? [];
    if (pid === undefined || parent === undefined || started === undefined)
      return [];
    const startedAt = isWindows ? Number(started) : Date.parse(started);
    return [{ pid: Number(pid), parent: Number(parent), startedAt }];
  });
}

/** Those of `roots` still in the list, and everything they have started. A gone root still names its children. */
function treesOf(roots: readonly Process[], all: readonly Process[]) {
  const found = new Map<number, Process>();
  const visit = (root: Process) => {
    const now = all.find(({ pid }) => pid === root.pid);
    // The number belongs to another process by now.
    if (now && now.startedAt > root.startedAt) return;
    if (now) found.set(now.pid, now);
    for (const child of all)
      if (
        child.parent === root.pid &&
        child.startedAt >= (now ?? root).startedAt &&
        !found.has(child.pid)
      )
        visit(child);
  };
  roots.forEach(visit);
  return [...found.values()];
}

function isAlive({ pid }: Process): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

function kill({ pid }: Process, logger: Logger): void {
  try {
    process.kill(pid, 'SIGKILL');
  } catch (error) {
    // It may have ended by itself since it was listed.
    logger.debug('cli process not ended', {
      pid,
      code: (error as NodeJS.ErrnoException).code,
    });
  }
}

/** Lets the program leave by itself, then ends what is left of its tree until nothing of it is alive. */
async function endTree(
  child: ChildProcessWithoutNullStreams,
  root: Process,
  logger: Logger,
): Promise<void> {
  const signal = AbortSignal.timeout(END_MS);
  /** Everything ever seen in the tree: a process that has gone still names those it has started. */
  const seen = new Map([[root.pid, root]]);
  const readTree = async () => {
    const alive = treesOf([...seen.values()], await listProcesses(signal));
    for (const process of alive) seen.set(process.pid, process);
    return alive;
  };
  try {
    // The tree is read before the program leaves: afterwards nothing ties its descendants to it.
    await readTree();
    const left = new Promise((resolve) => child.once('exit', resolve));
    child.stdin.end();
    if (isRunning(child))
      await Promise.race([left, delay(LEAVE_MS, undefined, { ref: false })]);
    // Read again after every round: a process may start another one just before it is ended.
    for (
      let rest = await readTree();
      rest.length > 0;
      rest = await readTree()
    ) {
      logger.info('cli processes ending', { count: rest.length });
      for (const process of rest) kill(process, logger);
    }
  } catch (error) {
    await stopTree(child);
    seen.delete(root.pid);
    const known = [...seen.values()];
    for (const process of known.filter(isAlive)) kill(process, logger);
    await delay(LEAVE_MS);
    logger.error('cli process tree not read to its end', {
      error,
      left: known.filter(isAlive).length + Number(isRunning(child)),
    });
  }
}

/** The start of a program in its folder and the end of everything it has started. */
export function openProgram(
  file: string,
  folder: string,
  logger: Logger,
): { run: CliRun; stop: () => Promise<void> } {
  const env = cliEnvironment();
  let stop = async () => {};
  let stopped = false;
  const launch: CliRun['launch'] = (args, own = env) => {
    if (stopped) throw new Error('The program is stopped');
    const child = spawn(file, args, {
      cwd: folder,
      env: own,
      windowsHide: true,
      detached: !isWindows,
    });
    // A program that has gone breaks the write to its input; its end is seen by `exit`.
    child.stdin.on('error', () => {});
    child.on('error', () => {});
    const { pid } = child;
    if (pid === undefined) throw new Error('The program was not started');
    const root = { pid, parent: process.pid, startedAt: Date.now() };
    stop = () => endTree(child, root, logger);
    return child;
  };
  return {
    run: { file, folder, env, launch, logger },
    stop: () => {
      stopped = true;
      return stop();
    },
  };
}
