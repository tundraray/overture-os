import type { execFile } from 'node:child_process';
import { once } from 'node:events';
import { tmpdir } from 'node:os';
import { expect, it, vi } from 'vitest';

import { createLogger } from '@overture-os/common';

const system = vi.hoisted(() => ({ lists: [] as string[] }));

vi.mock('node:child_process', async (importOriginal) => {
  const { promisify } = await import('node:util');
  const actual = await importOriginal<typeof import('node:child_process')>();
  return {
    ...actual,
    // The system gives the lists of its processes it was told, then fails as on a computer too busy to answer.
    execFile: Object.assign(actual.execFile.bind(null), {
      [promisify.custom]: async () => {
        const stdout = system.lists.shift();
        if (stdout === undefined) throw new Error('No list');

        return { stdout, stderr: '' };
      },
    }) as typeof execFile,
  };
});

const { openProgram } = await import('./process-tree');

const isRunning = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

// Catches: what the program has started works on when the program itself has left and the processes cannot be read.
it('ends the known processes of a program that has left when the list is not read', async () => {
  const messages: string[] = [];

  const { run, stop } = openProgram(
    process.execPath,
    tmpdir(),
    createLogger({
      sinks: [{ write: ({ message }) => void messages.push(message) }],
      minLevel: 'error',
    }),
  );

  const program = run.launch([
    '-e',
    `const child = require('node:child_process').spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { detached: true, stdio: 'ignore' });
     child.unref();
     console.log(child.pid);
     process.stdin.resume();`,
  ]);

  const [line] = await once(program.stdout, 'data');
  const pid = Number(String(line));
  expect(isRunning(pid)).toBe(true);
  const startedAt = Date.now() + 1000;

  system.lists.push(
    `${pid} ${program.pid} ${process.platform === 'win32' ? startedAt : new Date(startedAt).toString()}`,
  );

  await stop();

  await vi.waitFor(() => expect(isRunning(pid)).toBe(false));
  expect(messages).toEqual(['cli process tree not read to its end']);
}, 90_000);
