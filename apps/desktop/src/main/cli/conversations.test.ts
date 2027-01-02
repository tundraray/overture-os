import { randomUUID } from 'node:crypto';
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { createLogger } from '@overture-os/common';
import { memorySink, type MemorySink } from '@overture-os/common/testing';
import type {
  CliActions,
  CliConversation,
  FileSummary,
} from '@overture-os/contracts';

import type { AskServer } from '../command-channel';
import { isRunning } from '../testing';

import type {
  CliAdapter,
  CliEnd,
  CliMessage,
  CliOutput,
  CliReply,
  CliTurnRun,
} from './adapter';
import { openReceiver } from './testing';

// The computer is slow to list its processes, and the app reads the version of a real program.
vi.setConfig({ testTimeout: 90_000 });

const system = vi.hoisted(() => ({ base: '' }));
vi.mock('electron', () => ({ app: { getPath: () => system.base } }));

/** A program at work: what it was given; the test tells what it does. */
type Program = {
  run: CliTurnRun;
  got: CliMessage[];
  interrupted: boolean;
  end: (end: CliEnd) => void;
  pid?: number;
};

let programs: Program[] = [];
/** The next programs run a process of their own. */
let withProcess = false;

const adapter: CliAdapter = {
  program: { name: 'node', npm: [], minVersion: '1.0.0' },
  check: () => Promise.reject(new Error('Not asked here')),
  start: async (run) => {
    const end = Promise.withResolvers<CliEnd>();

    const program: Program = {
      run,
      got: [...run.messages],
      interrupted: false,
      end: end.resolve,
      ...(withProcess && {
        pid: run.launch(['-e', 'setInterval(() => {}, 1000)']).pid,
      }),
    };

    programs.push(program);
    return {
      send: async (message) => {
        program.got.push(message);
        return 'taken';
      },
      interrupt: async () => {
        program.interrupted = true;
      },
      end: end.promise,
    };
  },
};

vi.mock('./adapters', () => ({ CLI_ADAPTERS: { codex: adapter } }));
const { createConversations } = await import('./conversations');
const { changeProject } = await import('../employee-projects');

const PROJECT = randomUUID();
const DONE: CliEnd = { outcome: 'completed' };

const PLAN: FileSummary = {
  id: randomUUID(),
  name: 'plan.md',
  mediaType: 'text/markdown',
  kind: 'text',
  size: 4,
};

const ACTION: CliActions['actions'][number] = {
  name: 'plugin__project_folder__run_program',
  description: 'Runs a program',
  argsSchema: { type: 'object' },
  timeoutSeconds: 10,
  action: {
    plugin: { key: 'project_folder', name: 'Project folder' },
    title: 'Run a program',
  },
};

/** The server as one session of the app reaches it. */
function openServer() {
  const receivers = new Map<string, ReturnType<typeof openReceiver>>();

  const server = {
    receivers,
    takesEvents: true,
    /** How many batches it has let go without an answer. */
    lost: 0,
    actions: [] as CliActions['actions'],
    send: (async (path, { body }) => {
      if (path.startsWith('/api/files/')) return new Response('plan');

      const [id, route] = path.split('/').slice(-2);
      if (route === 'actions') {
        return Response.json({ threadId: id, actions: server.actions });
      }
      if (!server.takesEvents) {
        server.lost += 1;
        throw new Error('No connection');
      }

      return server.receiver(id).take(body as string);
    }) as AskServer,
    receiver(id: string) {
      const receiver = receivers.get(id) ?? openReceiver(id);
      receivers.set(id, receiver);
      return receiver;
    },
  };

  return server;
}

let logs: MemorySink;

const logged = (text: string) =>
  logs.records.filter(({ message }) => message === text).length;

const newConversation = (
  change: Partial<CliConversation> = {},
): CliConversation => ({
  conversationId: randomUUID(),
  placeId: randomUUID(),
  executor: 'codex',
  projectId: PROJECT,
  model: null,
  effort: null,
  lastSeq: 1,
  firstPending: false,
  ...change,
});

/** The app where Anna works, connected to the server. */
async function openApp() {
  const conversations = createConversations(
    () => {},
    createLogger({ sinks: [logs], minLevel: 'debug' }),
  );

  const server = openServer();
  await conversations.enter('anna');
  conversations.connect(server.send);

  /** Words of the server; they settle once it has accepted or refused them. */
  const take = (
    conversation: CliConversation,
    messageId: string,
    text: string,
    files: FileSummary[] = [],
  ) =>
    conversations.take(
      { do: 'message', conversation, messageId, text, files, byAgent: false },
      new AbortController().signal,
    );

  /** Waits until words wait in the feed for the lost server. */
  const unheard = async () => {
    const { lost } = server;
    await vi.waitFor(() => expect(server.lost).toBeGreaterThan(lost), 10_000);
  };

  const reconnect = () => {
    server.takesEvents = true;
    conversations.connect(server.send);
  };

  return { conversations, server, take, unheard, reconnect };
}

const started = (count: number) =>
  vi.waitFor(() => expect(programs).toHaveLength(count), 20_000);

const ended = (count: number) =>
  vi.waitFor(() => expect(logged('cli program ended')).toBe(count), 20_000);

const textsOf = ({ got }: Program) => got.map(({ text }) => text);

const kindsOf = ({ events }: ReturnType<typeof openReceiver>) =>
  events.map(({ kind }) => kind);

beforeEach(async () => {
  programs = [];
  withProcess = false;
  logs = memorySink();
  system.base = realpathSync.native(mkdtempSync(join(tmpdir(), 'cli-led-')));
  const folder = join(system.base, 'project');
  mkdirSync(folder);

  for (const userId of ['anna', 'boris']) {
    await changeProject(userId, PROJECT, (saved) => ({ ...saved, folder }));
  }
});

afterEach(() => {
  rmSync(system.base, { recursive: true, force: true, maxRetries: 10 });
});

// Catches: the program gets words the server has not accepted or has refused, a second message goes ahead of the first,
// words come without their file, or the turn ends before the answer to the words it has taken.
it('gives the program only accepted words, in order, and ends the turn after the last of them', async () => {
  const { conversations, server, take, unheard, reconnect } = await openApp();
  const conversation = newConversation({ firstPending: true });
  const { conversationId: id } = conversation;
  const history = server.receiver(id);
  const state = () => conversations.lead(conversation).snapshot().state;

  server.takesEvents = false;
  const first = take(conversation, id, 'first');
  conversations.lead(conversation).write({ text: 'second', files: [] });
  await unheard();

  expect(state()).toMatchObject({
    turn: { status: 'idle' },
    queue: [{ text: 'second' }],
  });

  reconnect();

  await expect(first).resolves.toEqual({
    outcome: 'success',
    value: { status: 'ready' },
  });

  await started(1);
  expect(textsOf(programs[0])).toEqual(['first', 'second']);
  await vi.waitFor(() => expect(history.events).toHaveLength(3));

  server.takesEvents = false;
  const third = take(conversation, 'm-3', 'third', [PLAN]);
  await unheard();
  programs[0].end(DONE);
  await ended(1);
  expect(state().turn.status).toBe('working');
  expect(textsOf(programs[0])).toEqual(['first', 'second']);

  reconnect();
  await expect(third).resolves.toMatchObject({ outcome: 'success' });
  await started(2);
  expect(textsOf(programs[1])).toEqual(['third']);
  expect(readFileSync(programs[1].got[0].files[0].path, 'utf8')).toBe('plan');
  programs[1].end(DONE);
  await vi.waitFor(() => expect(state().turn.status).toBe('idle'), 20_000);

  history.close('m-4');

  await expect(take(conversation, 'm-4', 'fourth')).resolves.toMatchObject({
    outcome: 'tool_error',
  });

  expect(state().turn.status).toBe('idle');
  expect(programs).toHaveLength(2);

  expect(kindsOf(history)).toEqual([
    'message',
    'message',
    'start',
    'message',
    'start',
    'end',
  ]);
});

// Catches: a turn the user has stopped reads as completed or starts again with the words that were on their way.
it.each([{ programIs: 'at work' }, { programIs: 'over' }])(
  'an interrupt wins over words the server has not accepted: the program is $programIs',
  async ({ programIs }) => {
    const { conversations, server, take, unheard, reconnect } = await openApp();
    const conversation = newConversation();
    const { conversationId: id } = conversation;
    const history = server.receiver(id);
    conversations.lead(conversation).write({ text: 'go', files: [] });
    await started(1);
    await vi.waitFor(() => expect(history.events).toHaveLength(2));

    server.takesEvents = false;
    const late = take(conversation, 'm-2', 'and the lint');
    await unheard();

    if (programIs === 'over') {
      programs[0].end(DONE);
      await ended(1);
    }

    expect(conversations.stop(id)).toBe('stopping');
    programs[0].end(DONE);

    await vi.waitFor(() =>
      expect(conversations.lead(conversation).snapshot().state.turn).toEqual({
        status: 'idle',
      }),
    );

    reconnect();
    await expect(late).resolves.toMatchObject({ outcome: 'success' });
    await vi.waitFor(() => expect(history.events).toHaveLength(4));

    expect(history.events.slice(2)).toMatchObject([
      { kind: 'message', messageId: 'm-2' },
      { kind: 'end', outcome: 'interrupted' },
    ]);

    expect(programs).toHaveLength(1);
  },
);

// Catches: an ended session stops the turn or loses what happened without it, a message goes past an open card, or the
// program hears two decisions.
it('works on while the session of the same employee is over', async () => {
  const { conversations, server } = await openApp();
  const conversation = newConversation();
  const { conversationId: id } = conversation;
  const history = server.receiver(id);
  const led = conversations.lead(conversation);
  led.write({ text: 'go', files: [] });
  await started(1);
  const [{ run, got, end }] = programs;
  conversations.disconnect();

  run.emit({
    kind: 'answer',
    generationId: 'g-1',
    text: '',
    calls: [{ callId: 'c-1', name: 'cli_command', args: { command: 'build' } }],
  });

  const reply: Promise<CliReply> = run.ask(
    {
      kind: 'permission',
      callId: 'c-1',
      subject: 'command',
      target: 'build',
      session: false,
    },
    new AbortController().signal,
  );

  led.write({ text: 'and the lint', files: [] });
  const { cards, queue } = led.snapshot().state;
  expect(queue).toMatchObject([{ text: 'and the lint' }]);
  expect(got).toHaveLength(1);

  const { requestId } = cards[0].request;
  expect(led.decide(requestId, { kind: 'allow' })).toBe('accepted');
  expect(led.decide(requestId, { kind: 'deny' })).toBe('accepted');
  expect(led.decide(randomUUID(), { kind: 'allow' })).toBe('gone');
  await expect(reply).resolves.toEqual({ kind: 'allow' });
  await vi.waitFor(() => expect(got).toHaveLength(2));
  end(DONE);
  await ended(1);

  await conversations.enter('anna');
  conversations.connect(server.send);
  await vi.waitFor(() => expect(kindsOf(history).at(-1)).toBe('end'), 10_000);

  expect(kindsOf(history)).toEqual([
    'message',
    'start',
    'answer',
    'request',
    'decision',
    'message',
    'end',
  ]);

  expect(history.events.at(-1)).toMatchObject(DONE);
  expect(history.runs.size).toBe(1);
});

// Catches: the events of one employee sent in the session of the next one, or the next one let in, by any of his
// sign-ins, while the program of the first still works.
it('another employee begins when the program is gone and sends nothing of the first', async () => {
  const { conversations } = await openApp();
  const conversation = newConversation();
  conversations.lead(conversation).write({ text: 'go', files: [] });
  await started(1);
  const [annas] = programs;
  const annasRun = conversations.runId();
  conversations.disconnect();

  const letIn: string[] = [];

  const entering = ['first', 'second'].map((signIn) =>
    conversations.enter('boris').then(() => letIn.push(signIn)),
  );

  await vi.waitFor(() => expect(annas.interrupted).toBe(true));
  await new Promise(setImmediate);
  expect(letIn).toEqual([]);

  annas.run.emit({
    kind: 'answer',
    generationId: 'g',
    text: 'mine',
    calls: [],
  });

  annas.end({ outcome: 'interrupted' });
  await Promise.all(entering);

  const server = openServer();
  conversations.connect(server.send);
  const own = newConversation();
  conversations.lead(own).write({ text: 'hello', files: [] });
  await started(2);
  programs[1].end(DONE);
  const history = server.receiver(own.conversationId);
  await vi.waitFor(() => expect(kindsOf(history).at(-1)).toBe('end'), 20_000);

  expect([...server.receivers.keys()]).toEqual([own.conversationId]);
  expect([...history.runs]).toEqual([conversations.runId()]);
  expect(conversations.runId()).not.toBe(annasRun);
});

// Catches: a sign-out that leaves the program at work, tells the server nothing of it, or goes on under the same run, so
// that the server never closes what was lost.
it('a sign-out ends the processes, then tells the server and begins another run', async () => {
  withProcess = true;
  const { conversations, server } = await openApp();
  const conversation = newConversation();
  const { conversationId: id } = conversation;
  const history = server.receiver(id);
  conversations.lead(conversation).write({ text: 'go', files: [] });
  await started(1);
  const [{ pid, end }] = programs;
  expect(isRunning(pid!)).toBe(true);
  const before = conversations.runId();

  const closing = conversations.close();
  end({ outcome: 'interrupted' });
  await vi.waitFor(() => expect(history.events).toHaveLength(3), 60_000);
  expect(isRunning(pid!)).toBe(false);

  expect(history.events.at(-1)).toMatchObject({
    kind: 'end',
    outcome: 'interrupted',
    reason: 'desktop_closed',
  });

  await closing;
  await conversations.enter('anna');
  expect(conversations.runId()).not.toBe(before);
});

// Catches: a zero character in a call of an action that runs it or makes the server refuse the whole conversation, and a
// program that starts when nothing it does can reach the history.
it('refuses an action with a zero character, and starts nothing once the server cannot read the events', async () => {
  const { conversations, server, take } = await openApp();
  server.actions = [ACTION];
  const conversation = newConversation();
  const { conversationId: id } = conversation;
  const history = server.receiver(id);
  const led = conversations.lead(conversation);
  led.write({ text: 'go', files: [] });
  await started(1);
  const [{ run, end }] = programs;

  const [here, there] = InMemoryTransport.createLinkedPair();
  await run.actionServer().connect(there);
  const client = new Client({ name: 'program', version: '1' });
  await client.connect(here);

  expect(
    await client.callTool({
      name: ACTION.name,
      arguments: { command: 'echo \0' },
    }),
  ).toMatchObject({
    isError: true,
    content: [
      { text: 'The arguments hold a zero character. Call without it.' },
    ],
  });

  await client.close();
  await vi.waitFor(() => expect(history.events).toHaveLength(4));

  expect(history.events.slice(2)).toMatchObject([
    { kind: 'action', args: { command: 'echo ' } },
    { kind: 'result', outcome: 'error' },
  ]);

  const send: AskServer = async () => new Response(null, { status: 400 });
  conversations.connect(send);
  run.emit({ kind: 'answer', generationId: 'g', text: 'more', calls: [] });

  await vi.waitFor(() => expect(programs[0].interrupted).toBe(true));
  end({ outcome: 'interrupted' });
  await ended(1);

  expect(() => led.write({ text: 'again', files: [] })).toThrow();
  expect(() => led.compact()).toThrow();

  await expect(take(conversation, 'm-2', 'again')).resolves.toMatchObject({
    outcome: 'tool_error',
  });

  expect(logged('cli program starting')).toBe(1);
});

// Catches: two calls of a conversation under one id, which the history refuses, when a program counts its calls anew in
// every turn; a result, a request or the words of a sub-agent that go to another call than in the program.
it('gives every call an id of its own, whatever the program calls it', async () => {
  const { server, take } = await openApp();
  const conversation = newConversation();
  const history = server.receiver(conversation.conversationId);

  const called = (text: string): CliOutput => ({
    kind: 'answer',
    generationId: randomUUID(),
    text,
    calls: [{ callId: 'item-1', name: 'cli_command', args: { command: text } }],
  });

  const done = (text: string): CliOutput => ({
    kind: 'result',
    callId: 'item-1',
    outcome: 'success',
    text,
    cut: false,
  });

  await take(conversation, 'm-1', 'first');
  await started(1);
  const [{ run }] = programs;
  run.emit(called('one'));

  run
    .ask(
      {
        callId: 'item-1',
        kind: 'permission',
        subject: 'command',
        target: 'one',
        session: false,
      },
      new AbortController().signal,
    )
    .catch(() => {});

  run.emit(done('one'));
  run.emit(called('two'));
  run.emit(done('two'));
  programs[0].end(DONE);
  await ended(1);

  await take(conversation, 'm-2', 'second');
  await started(2);
  programs[1].run.emit(called('three'));

  programs[1].run.emit({
    kind: 'answer',
    generationId: randomUUID(),
    text: 'Looking',
    calls: [],
    parentCallId: 'item-1',
  });

  programs[1].run.emit(done('three'));
  programs[1].end(DONE);

  await vi.waitFor(
    () =>
      expect(kindsOf(history).filter((kind) => kind === 'end')).toHaveLength(2),
    20_000,
  );

  const calls = history.events.flatMap((event) =>
    event.kind === 'answer' ? event.calls.map(({ callId }) => callId) : [],
  );

  expect(new Set(calls).size).toBe(3);

  const results = history.events.flatMap((event) =>
    event.kind === 'result' ? [[event.callId, event.text]] : [],
  );

  expect(results).toEqual([
    [calls[0], 'one'],
    [calls[1], 'two'],
    [calls[2], 'three'],
  ]);

  const named = history.events.flatMap((event) => {
    if (event.kind === 'request') return [event.request.callId];

    return event.kind === 'answer' && event.parentCallId !== undefined
      ? [event.parentCallId]
      : [];
  });

  expect(named).toEqual([calls[0], calls[2]]);
});
