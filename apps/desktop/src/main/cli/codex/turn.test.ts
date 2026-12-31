import type { ChildProcessWithoutNullStreams } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { tmpdir } from 'node:os';
import { createInterface } from 'node:readline';
import { PassThrough } from 'node:stream';
import { expect, it } from 'vitest';

import { createLogger } from '@overture-os/common';

import type { CliSession, CliTurnRun } from '../adapter';

import { startTurn } from './turn';

const THREAD = 'thread';

const ANSWERS: Record<string, object> = {
  initialize: {},
  'account/read': { account: null, requiresOpenaiAuth: false },
  'thread/start': { thread: { id: THREAD } },
};

/** A program that has begun a session and answers the first turn with `lines`. */
function programAnswering(
  lines: (id: number) => object[],
): ChildProcessWithoutNullStreams {
  const stdin = new PassThrough();
  const stdout = new PassThrough();
  const send = (line: object) => stdout.write(`${JSON.stringify(line)}\n`);

  createInterface({ input: stdin }).on('line', (line) => {
    const { id, method } = JSON.parse(line) as { id: number; method: string };
    if (method === 'turn/start') {
      for (const message of lines(id)) send(message);
    } else if (method in ANSWERS) {
      send({ id, result: ANSWERS[method] });
    }
  });

  return Object.assign(new EventEmitter(), {
    stdin,
    stdout,
    stderr: new PassThrough(),
  }) as unknown as ChildProcessWithoutNullStreams;
}

const inTurn = (method: string, turn: object) => ({
  method,
  params: { threadId: THREAD, turn: { id: 'turn', ...turn } },
});

// Catches: a session the program has not written yet is saved, and every later message finds no session.
it.each<{
  name: string;
  lines: (id: number) => object[];
  saved: CliSession[];
}>([
  {
    name: 'forgets a session whose first turn was refused',
    lines: (id) => [{ id, error: { code: -32_600, message: 'No' } }],
    saved: [],
  },
  {
    name: 'keeps a session whose first turn has started',
    lines: (id) => [
      { id, result: {} },
      inTurn('turn/started', {}),
      inTurn('turn/completed', { status: 'completed', error: null }),
    ],
    saved: [{ id: THREAD, signInsShown: [] }],
  },
])('$name', async ({ lines, saved }) => {
  const sessions: CliSession[] = [];

  const run: CliTurnRun = {
    file: 'codex',
    folder: tmpdir(),
    env: {},
    launch: () => programAnswering(lines),
    logger: createLogger({ sinks: [], minLevel: 'error' }),
    filesFolder: tmpdir(),
    session: undefined,
    saveSession: async (session) => {
      sessions.push(session);
    },
    model: null,
    effort: null,
    compact: false,
    messages: [{ id: 'm1', text: 'Hello', files: [] }],
    actions: [],
    actionServer: () => {
      throw new Error('No actions');
    },
    emit: () => {},
    write: () => {},
    ask: () => new Promise(() => {}),
  };

  await startTurn(run)
    .then(({ end }) => end)
    .catch(() => {});

  expect(sessions).toEqual(saved);
});
