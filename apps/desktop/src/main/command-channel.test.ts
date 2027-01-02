import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { silentLogger } from '@overture-os/common/testing';
import type { DesktopCommandResult } from '@overture-os/contracts';

import { receiveCommands, type CommandRun } from './command-channel';

const COMMAND = '00000000-0000-4000-8000-0000000000c1';
const OTHER = '00000000-0000-4000-8000-0000000000c2';
const DONE: DesktopCommandResult = { outcome: 'success', value: 'done' };

const data = (event: string, body: unknown) =>
  `event: ${event}\ndata: ${JSON.stringify(body)}\n\n`;

const action = (commandId: string) =>
  data('command', {
    commandId,
    kind: 'action',
    timeoutMs: 600_000,
    body: {
      callId: 'call-1',
      action: 'run_program',
      args: { command: 'build' },
      projectId: '00000000-0000-4000-8000-0000000000b1',
      threadId: null,
    },
  });

let employee: AbortController;

beforeEach(() => {
  employee = new AbortController();
});

afterEach(() => employee.abort());

/** The channel with a server that answers `statuses` in turn, then 204; every command runs until the test ends it. */
function openChannel(statuses: number[] = []) {
  const streams: ReadableStreamDefaultController<Uint8Array>[] = [];

  const runs: {
    id: string;
    signal: CommandRun['signal'];
    end: (result: DesktopCommandResult) => void;
  }[] = [];

  const answers: { id: string; result: unknown }[] = [];

  void receiveCommands({
    runId: '00000000-0000-4000-8000-000000000001',
    signal: employee.signal,
    onOpen: () => {},
    logger: silentLogger,
    runCommand: ({ commandId }, { signal }) =>
      new Promise((end) => runs.push({ id: commandId, signal, end })),
    send: async (path, init) => {
      if (init.method === 'GET') {
        const body = new ReadableStream<Uint8Array>({
          start: (stream) => {
            streams.push(stream);

            init.signal.addEventListener('abort', () =>
              stream.error(init.signal.reason),
            );
          },
        });

        return new Response(body);
      }

      answers.push({
        id: path.split('/').at(-2) ?? '',
        result: JSON.parse(init.body as string),
      });

      return new Response(null, { status: statuses.shift() ?? 204 });
    },
  });

  return {
    streams,
    runs,
    answers,
    say: (text: string) =>
      streams.at(-1)?.enqueue(new TextEncoder().encode(text)),
  };
}

const reconnected = (streams: unknown[]) =>
  vi.waitFor(() => expect(streams).toHaveLength(2), 5000);

// Catches: a program works on after its channel is lost, or runs or answers again in the next one.
it('stops the commands of a lost channel and repeats nothing in the next one', async () => {
  const { streams, runs, answers, say } = openChannel();
  say(data('ready', {}) + action(COMMAND));
  await vi.waitFor(() => expect(runs).toHaveLength(1));

  streams[0]?.close();
  await vi.waitFor(() => expect(runs[0]?.signal.aborted).toBe(true));
  runs[0]?.end(DONE);
  await reconnected(streams);
  say(data('ready', {}) + action(OTHER));
  await vi.waitFor(() => expect(runs).toHaveLength(2));
  runs[1]?.end(DONE);

  await vi.waitFor(() =>
    expect(answers).toEqual([{ id: OTHER, result: DONE }]),
  );

  expect(runs.map(({ id }) => id)).toEqual([COMMAND, OTHER]);
});

// Catches: stopping one call leaves its program working or stops the program of another call.
it('stops the command the server no longer needs and no other', async () => {
  const { runs, answers, say } = openChannel();
  say(action(COMMAND) + action(OTHER));
  await vi.waitFor(() => expect(runs).toHaveLength(2));

  say(data('stop', { commandId: COMMAND }));
  await vi.waitFor(() => expect(runs[0]?.signal.aborted).toBe(true));
  expect(runs[1]?.signal.aborted).toBe(false);
  for (const { end } of runs) end(DONE);

  await vi.waitFor(() =>
    expect(answers).toEqual([{ id: OTHER, result: DONE }]),
  );
});

const tooLarge = { outcome: 'tool_error', text: 'The result is too large.' };

// Catches: one refused answer stops the other programs, or the server waits to the deadline for an answer that is lost.
it.each([
  {
    answer: 'is too large',
    statuses: [413],
    sent: [DONE, tooLarge],
    lost: false,
  },
  { answer: 'comes too late', statuses: [404], sent: [DONE], lost: false },
  { answer: 'does not arrive', statuses: [502], sent: [DONE], lost: true },
])('when an answer $answer, the channel is lost: $lost', async (row) => {
  const { runs, answers, say, streams } = openChannel(row.statuses);
  say(action(COMMAND) + action(OTHER));
  await vi.waitFor(() => expect(runs).toHaveLength(2));

  runs[0]?.end(DONE);

  await vi.waitFor(() =>
    expect(answers.map(({ result }) => result)).toEqual(row.sent),
  );

  if (row.lost) {
    await reconnected(streams);
  } else {
    runs[1]?.end(DONE);

    await vi.waitFor(() =>
      expect(answers.at(-1)).toEqual({ id: OTHER, result: DONE }),
    );
  }

  expect(runs[1]?.signal.aborted).toBe(row.lost);
});

// Catches: a server newer than the app waits for an answer to a command the app does not know.
it('refuses a command of an unknown kind', async () => {
  const { answers, say } = openChannel();

  say(
    data('command', {
      commandId: COMMAND,
      kind: 'send_fax',
      timeoutMs: 1000,
      body: { to: '123' },
    }),
  );

  await vi.waitFor(() =>
    expect(answers).toEqual([
      {
        id: COMMAND,
        result: { outcome: 'refused', reason: 'desktop_outdated' },
      },
    ]),
  );
});
