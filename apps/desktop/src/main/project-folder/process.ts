import { execFile, spawn, type ChildProcess } from 'node:child_process';
import { join } from 'node:path';

import type { ActionRun } from './action-run';

export const isWindows = process.platform === 'win32';

/** How long the output of an ended program is waited for: a program that left its tree may hold it open. */
const OUTPUT_WAIT_MS = 2000;

/** A program of Windows itself by its full path: a short name may start a file of the project. */
export const systemProgram = (name: string): string =>
  join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', name);

export const isRunning = (child: ChildProcess) =>
  child.exitCode === null && child.signalCode === null;

/** Ends the program with all it has started. */
export async function stopTree(child: ChildProcess): Promise<void> {
  const { pid } = child;
  if (pid === undefined || !isRunning(child)) return;
  if (!isWindows) {
    process.kill(-pid, 'SIGKILL');
    return;
  }

  // The answer is not read: whether the program has ended is checked by the program itself.
  await new Promise<void>((resolve) =>
    execFile(
      systemProgram('taskkill.exe'),
      ['/PID', String(pid), '/T', '/F'],
      { windowsHide: true },
      () => resolve(),
    ),
  );
}

/**
 * Runs a program in the folder without input. At the deadline and when nobody waits for it, the whole tree of its
 * processes ends.
 */
export async function runProcess(
  {
    file,
    args = [],
    env,
    onOutput,
  }: {
    /** A program by its full path; without `args` — a line for the system shell. */
    file: string;
    args?: readonly string[];
    env?: NodeJS.ProcessEnv;
    onOutput: (chunk: Buffer, from: 'stdout' | 'stderr') => void;
  },
  { folder, deadline, signal }: ActionRun,
): Promise<{ exitCode: number | null; timedOut: boolean }> {
  signal.throwIfAborted();

  const child = spawn(file, args, {
    cwd: folder,
    env,
    shell: args.length === 0,
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
    // Its own group of processes, by which the tree is stopped; Windows stops it by the parent's number.
    detached: !isWindows,
  });

  child.stdout.on('data', (chunk: Buffer) => onOutput(chunk, 'stdout'));
  child.stderr.on('data', (chunk: Buffer) => onOutput(chunk, 'stderr'));
  let timedOut = false;
  let timer: NodeJS.Timeout | undefined;
  let stop = () => {};

  try {
    await new Promise<void>((resolve, reject) => {
      const waitForOutput = () => setTimeout(resolve, OUTPUT_WAIT_MS);
      child.on('error', reject);
      child.on('close', () => resolve());
      child.on('exit', waitForOutput);
      stop = () => void stopTree(child).then(waitForOutput, reject);
      signal.addEventListener('abort', stop);

      timer = setTimeout(() => {
        timedOut = isRunning(child);
        stop();
      }, deadline - Date.now());
    });
  } finally {
    clearTimeout(timer);
    signal.removeEventListener('abort', stop);
    child.stdout.destroy();
    child.stderr.destroy();
  }

  if (isRunning(child)) throw new Error('The program was not stopped');

  signal.throwIfAborted();
  return { exitCode: timedOut ? null : child.exitCode, timedOut };
}
