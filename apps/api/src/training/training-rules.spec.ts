import { canTrain, trainerClosedReason } from './training-rules';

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
