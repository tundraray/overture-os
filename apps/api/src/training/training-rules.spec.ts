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

// trainer-continue design-server.md KD-1, AC-01.3 – AC-01.5, DC-2: whether a trainer's conversation takes a message.
// Catches: a finished training, or a test run ended at the cap, by a stop or a failure, closed again; a working
//   training taking a message; a test run closed during its round; a test run without an agent closed as `agent_deleted`.
describe('trainerClosedReason', () => {
  it.each([
    ['a queued training', 'queued', null, false, 'working'],
    ['a running training', 'running', null, false, 'working'],
    ['a training waiting on its replays', 'waiting', null, false, 'working'],
    ['a completed training', 'completed', null, false, null],
    ['a stopped training', 'stopped', null, false, null],
    ['a failed training', 'failed', null, false, null],
    ['a training of a deleted agent', 'completed', null, true, 'agent_deleted'],
    ['a test run in its dialog', 'waiting', 'dialog', false, null],
    ['a test run at its result', 'waiting', 'result', false, null],
    ['a test run ended at the cap', 'stopped', 'ended', false, null],
    ['a failed test run', 'failed', 'ended', false, null],
    ['a working test run', 'waiting', 'working', false, null],
    ['a test run whose agent was taken', 'completed', 'taken', false, 'taken'],
    [
      'a test run whose created agent was deleted',
      'waiting',
      'result',
      true,
      'agent_deleted',
    ],
  ] as const)('%s', (_, rootStatus, testRunPhase, agentDeleted, reason) => {
    expect(
      trainerClosedReason({ rootStatus, testRunPhase, agentDeleted }),
    ).toBe(reason);
  });
});
