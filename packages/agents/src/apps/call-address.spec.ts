import { describe, expect, it } from 'vitest';

import { callAddress, type LocalCaller, type SentFrom } from './call-address';

const OFFICE = 'office computer';
const HOME = 'home computer';
const WEB = null;

/** The last message to one conversation of the chain, written at this minute. */
const at = (minute: number, installationId: string | null): SentFrom => ({
  createdAt: new Date(Date.UTC(2026, 11, 30, 10, minute)),
  installationId,
});
const agent = (...lastMessages: SentFrom[]): LocalCaller => ({
  kind: 'agent',
  lastMessages,
});
const client = (
  installationId: string | null,
  ...lastMessages: SentFrom[]
): LocalCaller => ({ kind: 'client', installationId, lastMessages });
const card = (installationId: string | null): LocalCaller => ({
  kind: 'card',
  installationId,
  callInstallationId: OFFICE,
});

/** A CLI that works at the office, whatever client the user goes on with the root conversation from. */
const cli: LocalCaller = { kind: 'cli', installationId: OFFICE };

// Red when the web or another computer of the user reaches the files and programs of the one the work goes on.
describe('a local call goes only to the computer its work goes on', () => {
  it.each<[string, LocalCaller, string]>([
    [
      'agent, the last message from the desktop app',
      agent(at(1, OFFICE)),
      OFFICE,
    ],
    [
      'agent, the last message from the web or a schedule',
      agent(at(1, WEB)),
      'desktop_required',
    ],
    ['agent, nobody wrote', agent(), 'desktop_required'],
    [
      'nested subagent nobody wrote to, by the root',
      agent(at(1, OFFICE)),
      OFFICE,
    ],
    [
      'nested subagent, its own web message after the desktop root',
      agent(at(3, WEB), at(1, OFFICE)),
      'desktop_required',
    ],
    [
      'nested subagent, the root moved to another computer later',
      agent(at(1, OFFICE), at(2, WEB), at(3, HOME)),
      HOME,
    ],
    [
      'nested subagent, the one between it and the root was written to last',
      agent(at(1, WEB), at(3, OFFICE), at(2, HOME)),
      OFFICE,
    ],
    ['button in the web', client(WEB, at(1, OFFICE)), 'desktop_required'],
    ['button on the same computer', client(OFFICE, at(1, OFFICE)), OFFICE],
    [
      'button on another computer',
      client(HOME, at(1, OFFICE)),
      'other_desktop',
    ],
    ['button after a message from the web', client(HOME, at(1, WEB)), HOME],
    ['screen of a new chat', client(HOME), HOME],
    ['card on the computer of the call', card(OFFICE), OFFICE],
    ['card on another computer', card(HOME), 'other_desktop'],
    ['card in the web', card(WEB), 'other_desktop'],
    ['CLI, the root conversation continued from the web', cli, OFFICE],
  ])('%s', (_, caller, expected) => {
    const address = callAddress(caller);
    expect(
      address.kind === 'computer' ? address.installationId : address.reason,
    ).toBe(expected);
  });
});
