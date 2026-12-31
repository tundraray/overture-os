import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';

import { createLogger } from '@overture-os/common';
import {
  CliTurnEventsSchema,
  type CliEvent,
  type CliTurn,
  type CliTurnEvents,
  type FileSummary,
} from '@overture-os/contracts';

import type { AskServer } from '../command-channel';

import type { CliAdapter, CliEnd } from './adapter';

// Real programs are slow to start on a busy computer.
vi.setConfig({ testTimeout: 90_000 });

const system = vi.hoisted(() => ({ base: '', script: '' }));
vi.mock('electron', () => ({ app: { getPath: () => system.base } }));

/**
 * Answers every message with its text, starts a process of its own on `work`, asks for a permission on `ask`, ends on
 * `finish` and does not hear an interrupt.
 */
const PROGRAM = `
const say = (line) => console.log(JSON.stringify(line));
let answers = 0;
require('node:readline').createInterface({ input: process.stdin }).on('line', (line) => {
  const { message, answer } = JSON.parse(line);
  if (answer) return say({ text: 'answer ' + ++answers + ' ' + answer });
  say({ text: message });
  if (message === 'env')
    say({ text: [process.env.CLAUDECODE, process.env.ANTHROPIC_BASE_URL].join() });
  if (message === 'work') {
    const { pid } = require('node:child_process').spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)']);
    say({ call: 'work-1', text: 'pid ' + pid });
  }
  if (message === 'ask') say({ ask: 'ask-1' });
  if (message === 'finish') say({ end: true });
});
`;

const fakeAdapter: CliAdapter = {
  program: { name: 'node', npm: [], minVersion: '1.0.0' },
  check: () => Promise.reject(new Error('not asked here')),
  start: async ({ launch, emit, ask, messages }) => {
    const child = launch([system.script]);

    const tell = (line: object) =>
      child.stdin.write(`${JSON.stringify(line)}\n`);

    const end = Promise.withResolvers<CliEnd>();
    let generation = 0;

    createInterface({ input: child.stdout }).on('line', (line) => {
      const said = JSON.parse(line);
      if (said.end) return end.resolve({ outcome: 'completed' });
      if (said.ask) {
        return void ask(
          {
            kind: 'permission',
            callId: said.ask,
            subject: 'command',
            target: 'build',
            session: false,
          },
          new AbortController().signal,
        ).then(
          ({ kind }) => tell({ answer: kind }),
          () => {},
        );
      }

      emit({
        kind: 'answer',
        generationId: `g${++generation}`,
        text: said.text,
        calls: said.call
          ? [
              {
                callId: said.call,
                name: 'cli_command',
                args: { command: 'serve' },
              },
            ]
          : [],
      });
    });

    for (const { text } of messages) tell({ message: text });
    return {
      send: async ({ text }) => {
        tell({ message: text });
        return 'taken';
      },
      interrupt: async () => {},
      end: end.promise,
    };
  },
};

vi.mock('./adapters', () => ({ CLI_ADAPTERS: { codex: fakeAdapter } }));
const { createTurns } = await import('./turns');
const { filesFolder, preparePlace, readPlace } = await import('./place');
const { changeProject } = await import('../employee-projects');

const logger = createLogger({ sinks: [], minLevel: 'error' });
const TURN = '00000000-0000-4000-8000-0000000000a1';
const PLACE = 'thread-1';

/** The server's side of a turn: takes events as the route does and answers as told. */
function openServer() {
  const history: CliEvent[] = [];

  const server = {
    history,
    /** What the program asks for now, by the last request. */
    requests: [] as CliTurnEvents['requests'],
    mode: 'attached' as 'attached' | 'answer_lost' | 409 | 410,
    refusals: 0,
    send: (async (_path, init) => {
      const { events, requests } = CliTurnEventsSchema.parse(
        JSON.parse(init.body as string),
      );

      if (typeof server.mode === 'number') {
        server.refusals += 1;
        return new Response(null, { status: server.mode });
      }

      const accepted = history.length;

      for (const event of events) {
        if (event.number > history.length) history.push(event);
      }

      if (server.mode === 'answer_lost' && history.length > accepted) {
        server.mode = 'attached';
        throw new Error('The answer is lost');
      }

      server.requests = requests;
      return Response.json({ accepted: history.length });
    }) as AskServer,
    texts: () =>
      history.flatMap((event) => (event.kind === 'answer' ? [event.text] : [])),
  };

  return server;
}

const message = (text: string) => ({ id: `m-${text}`, text, files: [] });

const command = (texts: string[], change: Partial<CliTurn> = {}): CliTurn => ({
  turnId: TURN,
  conversationId: 'thread-1',
  placeId: PLACE,
  executor: 'codex',
  messages: texts.map(message),
  stop: false,
  ...change,
});

const START = {
  model: null,
  effort: null,
  compact: false,
  projectId: null,
  actions: [],
};

const isRunning = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

beforeAll(() => {
  system.base = realpathSync.native(mkdtempSync(join(tmpdir(), 'cli-turn-')));
  system.script = join(system.base, 'program.cjs');
  writeFileSync(system.script, PROGRAM);
});

afterAll(() => {
  rmSync(system.base, { recursive: true, force: true, maxRetries: 10 });
});

/** A folder of its own for a conversation. */
async function openPlace(placeId: string): Promise<void> {
  const folder = join(system.base, `project-${placeId}`);
  mkdirSync(folder);

  await preparePlace(
    { placeId, source: { folder }, files: [] },
    {
      userId: 'anna',
      send: () => Promise.reject(new Error('no files')),
      signal: new AbortController().signal,
      logger,
    },
  );
}

// Catches: an event is lost, repeated or renumbered, a lost channel ends the program, or a message or a decision
// reaches the program twice.
it('goes on without the channel and tells the server everything once', async () => {
  await openPlace(PLACE);
  vi.stubEnv('CLAUDECODE', '1');
  vi.stubEnv('ANTHROPIC_BASE_URL', 'https://provider.test');
  const turns = createTurns(logger);
  const server = openServer();
  const employee = { userId: 'anna', send: server.send };

  const run = (body: CliTurn, signal = new AbortController().signal) =>
    turns.run(body, signal, employee);

  server.mode = 'answer_lost';
  const channel = new AbortController();
  const lost = run(command(['env'], { start: START }), channel.signal);

  await vi.waitFor(
    () => expect(server.texts()).toEqual(['env', ',https://provider.test']),
    20_000,
  );

  // The program asks while the channel is lost and no step is there to take it.
  void run(command(['env', 'ask']), channel.signal).catch(() => {});
  server.mode = 409;
  channel.abort(new Error('channel lost'));
  await expect(lost).rejects.toThrow('channel lost');
  await vi.waitFor(() => expect(server.refusals).toBeGreaterThan(0));
  await new Promise((resolve) => setTimeout(resolve, 500));
  expect(server.texts()).not.toContain('answer 1 allow');

  server.mode = 'attached';
  const again = run(command(['env', 'ask', 'more']));
  await vi.waitFor(() => expect(server.requests).toHaveLength(1), 10_000);
  const { requestId } = server.requests[0];

  const decision = {
    turnId: TURN,
    requestId,
    answer: { kind: 'allow' as const },
  };

  expect(turns.answer(decision)).toBe('accepted');
  expect(turns.answer(decision)).toBe('accepted');
  expect(turns.answer({ ...decision, requestId: 'other' })).toBe('gone');
  await vi.waitFor(() => expect(server.texts()).toContain('answer 1 allow'));

  const last = run(command(['env', 'ask', 'more', 'finish']));
  await expect(last).resolves.toEqual({ status: 'ended' });
  await expect(again).resolves.toEqual({ status: 'ended' });

  expect(server.texts().toSorted()).toEqual(
    [
      'env',
      ',https://provider.test',
      'ask',
      'more',
      'answer 1 allow',
      'finish',
    ].toSorted(),
  );

  expect(server.history.map(({ number }) => number)).toEqual([
    1, 2, 3, 4, 5, 6, 7,
  ]);

  expect(server.history.at(-1)).toMatchObject({
    kind: 'end',
    outcome: 'completed',
    messageIds: ['m-env', 'm-ask', 'm-more', 'm-finish'],
  });

  // A turn that is over is not started again.
  await expect(run(command(['env']))).resolves.toEqual({
    status: 'turn_unknown',
  });
});

// Catches: the reason a turn did not start is lost with the step that was attached, and the feed names another one.
it('tells why it did not start to the step that comes later', async () => {
  const turns = createTurns(logger);
  const server = openServer();
  server.mode = 409;
  const employee = { userId: 'anna', send: server.send };
  const channel = new AbortController();
  const body = { placeId: 'no-place', conversationId: 'no-place' };

  const started = turns.run(
    command(['env'], { ...body, start: START }),
    channel.signal,
    employee,
  );

  channel.abort(new Error('channel lost'));
  await expect(started).rejects.toThrow('channel lost');
  await vi.waitFor(() => expect(server.refusals).toBeGreaterThan(1));

  server.mode = 'attached';

  await expect(
    turns.run(
      command(['env', 'more'], body),
      new AbortController().signal,
      employee,
    ),
  ).resolves.toEqual({ status: 'ended' });

  expect(server.history).toEqual([
    {
      kind: 'end',
      number: 1,
      outcome: 'failed',
      reason: 'folder_not_chosen',
      messageIds: [],
    },
  ]);
});

// Catches: a CLI another agent started has no folder or no file of its assignment, which no window has prepared.
it('works in the folder of the project with the files of its messages', async () => {
  const PROJECT = '00000000-0000-4000-8000-0000000000c1';

  const file: FileSummary = {
    id: '00000000-0000-4000-8000-0000000000f1',
    name: 'plan.md',
    mediaType: 'text/markdown',
    kind: 'text',
    size: 4,
  };

  const folder = join(system.base, 'project-assigned');
  mkdirSync(folder);
  await changeProject('anna', PROJECT, (saved) => ({ ...saved, folder }));
  const server = openServer();

  const body = command(['env', 'finish'], {
    placeId: 'assigned',
    conversationId: 'assigned',
    start: { ...START, projectId: PROJECT },
  });

  body.messages[0].files.push(file);

  const turns = createTurns(logger);

  await expect(
    turns.run(body, new AbortController().signal, {
      userId: 'anna',
      send: async (path, init) =>
        path === `/api/files/${file.id}/content`
          ? new Response('plan')
          : server.send(path, init),
    }),
  ).resolves.toEqual({ status: 'ended' });

  expect(server.history.at(-1)).toMatchObject({ outcome: 'completed' });

  expect(await readPlace('anna', 'assigned')).toEqual({
    folder,
    used: true,
    files: { [file.id]: file.name },
  });

  expect(
    readFileSync(
      join(filesFolder('anna', 'assigned'), file.id, file.name),
      'utf8',
    ),
  ).toBe('plan');

  await turns.close();
});

// Catches: a program or a process it has started works on after its turn, or the turn ends without its last events.
// The rows run together: each mostly waits for the system to list its processes.
it.concurrent.each([
  { by: 'the server that has closed it', placeId: 'closed', end: undefined },
  { by: 'a stop', placeId: 'stopped', end: { outcome: 'interrupted' } },
  {
    by: 'the closing app',
    placeId: 'app-closed',
    end: { outcome: 'interrupted', reason: 'desktop_closed' },
  },
])('leaves no process after $by', async ({ by, placeId, end }) => {
  await openPlace(placeId);
  const turns = createTurns(logger);
  const server = openServer();
  const employee = { userId: 'anna', send: server.send };
  const channel = new AbortController();

  const started = turns.run(
    command(['work'], { start: START, placeId, conversationId: placeId }),
    channel.signal,
    employee,
  );

  await vi.waitFor(() => expect(server.texts()).toHaveLength(2), 20_000);
  const pid = Number(server.texts()[1].slice('pid '.length));
  expect(isRunning(pid)).toBe(true);

  if (by === 'a stop') {
    await expect(
      turns.run(command(['work'], { stop: true }), channel.signal, employee),
    ).resolves.toEqual({ status: 'ended' });
  } else if (end) {
    await turns.close();
  } else {
    server.mode = 410;
    channel.abort(new Error('channel lost'));
    await expect(started).rejects.toThrow('channel lost');
  }

  if (end)
  // The turn ends by itself; the time is for a computer slow to list its processes.
  {
    // Its end is told only after the last process has gone.
    expect(isRunning(pid)).toBe(false);

    expect(server.history.slice(2)).toEqual([
      { kind: 'end', number: 3, messageIds: ['m-work'], ...end },
    ]);

    await expect(started).resolves.toEqual({ status: 'ended' });
  } else {
    await vi.waitFor(() => expect(isRunning(pid)).toBe(false), 50_000);
  }

  await turns.close();
});
