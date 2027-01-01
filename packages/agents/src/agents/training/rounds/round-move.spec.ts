import type { Attempt } from '@overture-os/contracts';

import { trainingMove, type TrainingMove } from './round-move';

const VERSION = '00000000-0000-4000-8000-000000000001';

/** An attempt without an outcome. */
const attempt = (round: number, versionId: string | null): Attempt => {
  const open = {
    round,
    number: 1,
    startSpentUsd: 0,
    pairs: [],
    outcome: null,
    activatedAt: null,
  };

  return versionId === null ? { ...open, versionId } : { ...open, versionId };
};

type Facts = Parameters<typeof trainingMove>[0];

/** Round 2 with attempt 1 open for the model's proposal. */
const proposing: Facts = {
  training: { round: 2, attempts: [attempt(2, null)], roundEnds: [null, null] },
  userMessage: false,
  proposalClosed: false,
  reserveReached: false,
};

// Catches: a turn handed to the wrong side by the round's states — an attempt of an earlier round, a message while the
//   round has no end or a reached reserve deciding the move wrongly.
describe('trainingMove', () => {
  it.each<[string, Partial<Facts>, TrainingMove]>([
    [
      'no attempt is open yet -> code',
      { training: { round: 2, attempts: [], roundEnds: [null, null] } },
      'code',
    ],
    ['the open attempt has no version -> model', {}, 'model'],
    [
      'its proposal closed without a version -> code',
      { proposalClosed: true },
      'code',
    ],
    ['the reserve reached -> code', { reserveReached: true }, 'code'],
    [
      'the open attempt has a version -> code',
      {
        training: {
          round: 2,
          attempts: [attempt(2, VERSION)],
          roundEnds: [null, null],
        },
      },
      'code',
    ],
    [
      'a message while the round has no end, a version being assessed -> model',
      {
        training: {
          round: 2,
          attempts: [attempt(2, VERSION)],
          roundEnds: [null, null],
        },
        userMessage: true,
      },
      'model',
    ],
    [
      'the round ended stopped before its first attempt -> model',
      { training: { round: 2, attempts: [], roundEnds: [null, 'stopped'] } },
      'model',
    ],
  ])('%s', (_, change, move) => {
    expect(trainingMove({ ...proposing, ...change })).toBe(move);
  });
});
