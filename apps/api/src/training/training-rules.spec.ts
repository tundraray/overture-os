import type { Attempt, AttemptOutcome } from '@overture-os/contracts';

import {
  activatableAttempt,
  canTrain,
  pinActivation,
  trainerClosedReason,
} from './training-rules';

// design-training.md KD-8: who may train an agent and switch on its training's version.
// Catches: an author without the right, or a holder of the right to train any agent on a private agent, let through; the admin right
//   counted as a training right.
describe('canTrain', () => {
  it.each([
    [
      'the author with trainOwn',
      { trainOwn: true, trainAny: false },
      { isAuthor: true, inPanel: false },
      true,
    ],
    [
      'the author without it',
      { trainOwn: false, trainAny: false },
      { isAuthor: true, inPanel: false },
      false,
    ],
    [
      'trainAny on an agent in the panel',
      { trainOwn: false, trainAny: true },
      { isAuthor: false, inPanel: true },
      true,
    ],
    [
      'trainAny on an unshared private agent',
      { trainOwn: false, trainAny: true },
      { isAuthor: false, inPanel: false },
      false,
    ],
    // The admin right is no input: an admin without either training right is refused even on an agent in the panel.
    [
      'the admin right alone',
      { trainOwn: false, trainAny: false },
      { isAuthor: false, inPanel: true },
      false,
    ],
  ] as const)('%s', (_, rights, agent, allowed) => {
    expect(canTrain(rights, agent)).toBe(allowed);
  });
});

// trainer-continue design-server.md KD-1, AC-01.3 – AC-01.5, DC-2: whether a trainer takes a message.
// Catches: a finished training closed; a working trainer taking a message; the trainer of a test run taking one.
describe('trainerClosedReason', () => {
  it.each([
    ['a running training', false, 'running', false, 'working'],
    ['a training waiting on its replays', false, 'waiting', false, 'working'],
    ['a completed training', false, 'completed', false, null],
    ['a stopped training', false, 'stopped', false, null],
    ['a failed training', false, 'failed', false, null],
    [
      'a training of a deleted agent',
      false,
      'completed',
      true,
      'agent_deleted',
    ],
    ['a test run in its dialog', true, 'waiting', false, 'test_run'],
    ['a finished test run', true, 'completed', false, 'test_run'],
  ] as const)('%s', (_, testRun, rootStatus, agentDeleted, reason) => {
    expect(trainerClosedReason({ testRun, rootStatus, agentDeleted })).toBe(
      reason,
    );
  });
});

const side = {
  durationMs: 1000,
  steps: 2,
  modelCalls: 2,
  toolCalls: 1,
  subagents: 0,
  depth: 0,
  inputTokens: 100,
  outputTokens: 50,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
  costUsd: 0.01,
  errors: {
    invalidArguments: 0,
    refusals: 0,
    connection: 0,
    limits: 0,
    procedures: 0,
  },
  reAsks: 0,
  solved: 3,
  costPerSolved: 0.0033,
};
const outcome: AttemptOutcome = {
  assessed: 3,
  tasks: 3,
  passed: false,
  failure: 'below_base',
  quality: 3,
  baseQuality: 3.5,
  attempt: side,
  base: side,
  costUsd: 0.05,
  threshold: 3,
  drop: 0.25,
};
const VERSION = '00000000-0000-4000-8000-000000000001';
const OTHER = '00000000-0000-4000-8000-000000000002';
const attempt = (
  round: number,
  versionId: string,
  assessed: boolean,
  activatedAt: string | null = null,
): Attempt => {
  const common = { round, number: 1, versionId, startSpentUsd: 0, pairs: [] };
  return assessed
    ? { ...common, outcome, activatedAt }
    : { ...common, outcome: null, activatedAt: null };
};

// Which attempt the starter may switch on: one assessed attempt of the latest round, while the trainer does not work.
// Catches: an unassessed attempt, an attempt of an earlier round or a second attempt of the round switched on.
describe('activatableAttempt', () => {
  it.each([
    [
      'an assessed attempt of the latest round',
      'done',
      [attempt(2, VERSION, true)],
      true,
    ],
    [
      'a failed check is assessed too',
      'stopped',
      [attempt(2, VERSION, true)],
      true,
    ],
    ['while the trainer works', 'running', [attempt(2, VERSION, true)], false],
    [
      'an attempt not assessed yet',
      'done',
      [attempt(2, VERSION, false)],
      false,
    ],
    [
      'an attempt of an earlier round',
      'done',
      [attempt(1, VERSION, true)],
      false,
    ],
    ['a version of no attempt', 'done', [attempt(2, OTHER, true)], false],
    [
      'a second attempt of the round',
      'done',
      [
        attempt(2, OTHER, true, '2026-12-13T10:00:00.000Z'),
        attempt(2, VERSION, true),
      ],
      false,
    ],
    [
      'after an attempt of an earlier round was on',
      'failed',
      [
        attempt(1, OTHER, true, '2026-12-13T10:00:00.000Z'),
        attempt(2, VERSION, true),
      ],
      true,
    ],
  ] as const)('%s', (_, status, attempts, allowed) => {
    const found = activatableAttempt({
      status,
      round: 2,
      attempts,
      versionId: VERSION,
    });
    expect(found?.versionId === VERSION).toBe(allowed);
  });
});

// What an activation does with each preloaded skill of the version.
// Catches: another training's draft switched on, an unavailable skill let through, an own draft refused.
describe('pinActivation', () => {
  it.each([
    ['a draft this training wrote', 't-1', true, false, 'activate'],
    ["another training's draft", 't-2', true, false, 'unavailable'],
    [
      'a new version this training wrote of an attachable skill',
      't-1',
      false,
      true,
      'keep',
    ],
    ['an attachable skill', null, false, true, 'keep'],
    ['a deleted or unavailable skill', null, false, false, 'unavailable'],
  ] as const)('%s', (_, writtenBy, draft, attachable, outcome) => {
    expect(
      pinActivation({
        trainingId: 't-1',
        skill: { trainingId: writtenBy, draft },
        attachable,
      }),
    ).toBe(outcome);
  });
});
