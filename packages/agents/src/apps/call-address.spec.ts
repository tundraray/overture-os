import { describe, expect, it } from 'vitest';

import { latestComputer, type SentFrom } from './call-address';

const OFFICE = 'office computer';
const HOME = 'home computer';
const WEB = null;

/** The last message to one conversation of the chain, written at this minute. */
const at = (minute: number, installationId: string | null): SentFrom => ({
  createdAt: new Date(Date.UTC(2026, 11, 30, 10, minute)),
  installationId,
});

// Red when an agent reaches the files and programs of another computer than the one its work goes on.
describe('a call of an agent goes to the computer of the latest message', () => {
  it.each<[string, SentFrom[], string | null]>([
    ['nobody wrote', [], null],
    ['its own web message after the root', [at(3, WEB), at(1, OFFICE)], null],
    [
      'the root moved to another computer later',
      [at(1, OFFICE), at(2, WEB), at(3, HOME)],
      HOME,
    ],
    [
      'the agent between it and the root was written to last',
      [at(1, WEB), at(3, OFFICE), at(2, HOME)],
      OFFICE,
    ],
  ])('%s', (_, messages, expected) => {
    expect(latestComputer(messages)).toBe(expected);
  });
});
