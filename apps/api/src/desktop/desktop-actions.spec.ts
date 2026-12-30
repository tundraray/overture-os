import type { MessageEvent } from '@nestjs/common';
import type { DesktopAddress } from '@overture-os/agents';
import { createLogger } from '@overture-os/common';
import type { DesktopCommandResult } from '@overture-os/contracts';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { DesktopActions } from './desktop-actions';
import { DesktopChannels } from './desktop-channels';

const ANNA = '00000000-0000-4000-8000-000000000001';
const BORIS = '00000000-0000-4000-8000-000000000002';
const LAPTOP = '00000000-0000-4000-8000-0000000000a1';
const OFFICE = '00000000-0000-4000-8000-0000000000a2';
const PROJECT = '00000000-0000-4000-8000-0000000000b1';
const address: DesktopAddress = { ownerId: ANNA, installationId: LAPTOP };
const DONE: DesktopCommandResult = { outcome: 'success', value: 'done' };

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

function openServer() {
  const channels = new DesktopChannels();
  const actions = new DesktopActions(
    channels,
    createLogger({ sinks: [], minLevel: 'error' }),
  );
  const connect = (to: DesktopAddress) => {
    const events: MessageEvent[] = [];
    const stream = channels.open(to).subscribe((event) => events.push(event));
    return { events, close: () => stream.unsubscribe() };
  };
  const run = (signal = new AbortController().signal) =>
    actions.run({
      address,
      callId: 'call-1',
      action: 'write_file',
      args: { path: 'a.txt', replace: '', text: 'a' },
      projectId: PROJECT,
      threadId: null,
      timeoutMs: 30_000,
      signal,
    });
  return { channels, actions, connect, run };
}

const commandsOf = (events: MessageEvent[]) =>
  events.filter(({ type }) => type === 'command');
const commandIdOf = (events: MessageEvent[]) =>
  (commandsOf(events)[0]!.data as { commandId: string }).commandId;

// Catches: a lost command waits for its deadline or for ever, goes to the computer again, or takes a late answer.
it.each([
  { end: 'a closed channel', last: 'command' },
  { end: 'a new channel of the same installation', last: 'command' },
  { end: 'a stopped call', last: 'stop' },
  { end: 'no answer in time', last: 'stop' },
])('ends the command with a lost connection on $end', async ({ end, last }) => {
  const { channels, connect, run } = openServer();
  const first = connect(address);
  const stop = new AbortController();
  const running = run(stop.signal);
  const commandId = commandIdOf(first.events);

  if (end === 'a closed channel') first.close();
  else if (end === 'a stopped call') stop.abort();
  else if (end === 'no answer in time') vi.advanceTimersByTime(40_000);
  const second = connect(address);

  expect(await running).toEqual({ outcome: 'connection_lost' });
  expect(commandsOf(first.events)).toHaveLength(1);
  const sent = first.events.filter(({ type }) => type !== 'ping');
  expect(sent.at(-1)?.type).toBe(last);
  expect(second.events.map(({ type }) => type)).toEqual(['ready']);
  expect(() => channels.answer(address, commandId, DONE)).toThrow(
    'Command not found',
  );
});

// Catches: another employee or another computer ends the command, or one command ends twice.
it('takes one answer, from the installation the command went to', async () => {
  const { channels, connect, run } = openServer();
  const { events } = connect(address);
  const others = [
    { ownerId: BORIS, installationId: LAPTOP },
    { ownerId: ANNA, installationId: OFFICE },
  ].map((other) => ({ other, events: connect(other).events }));
  const running = run();
  const commandId = commandIdOf(events);

  for (const { other, events: received } of others) {
    expect(commandsOf(received)).toEqual([]);
    expect(() =>
      channels.answer(other, commandId, { outcome: 'success', value: 'fake' }),
    ).toThrow('Command not found');
  }
  channels.answer(address, commandId, DONE);

  expect(await running).toEqual(DONE);
  expect(() => channels.answer(address, commandId, DONE)).toThrow(
    'Command not found',
  );
});

// Catches: a step of an agent fails or hangs because the employee's computer is off or silent.
it.each([
  { computer: 'without a channel', connected: false },
  { computer: 'that does not answer', connected: true },
])('answers for a computer $computer', async ({ connected }) => {
  const { actions, connect, run } = openServer();
  if (connected) connect(address);
  const asked = actions.available({
    address,
    projectId: PROJECT,
    actions: ['read_file'],
  });
  vi.advanceTimersByTime(5000);

  expect([...(await asked)]).toEqual([
    ['read_file', { available: false, reason: 'desktop_offline' }],
  ]);
  if (!connected)
    expect(await run()).toEqual({
      outcome: 'refused',
      reason: 'desktop_offline',
    });
});
