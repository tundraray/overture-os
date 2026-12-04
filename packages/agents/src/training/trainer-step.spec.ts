import { trainingMove } from './trainer-step';

/** The round's code part runs: a version proposed, task 6 open, no message of the employee after it. */
const codeRound = {
  versionProposed: true,
  proposalClosed: true,
  summaryClosed: false,
  messageDelivered: false,
  proposedSinceLastMessage: true,
};

// trainer-continue design-server.md, KD-5; AC-03.1, DC-3, DC-5.
// Catches: a message after the summary or after a stop in the middle of the replays handed to code (the trainer ends
//   without an answer or spends money on an abandoned round again); a retry after a failure in the code part handed
//   to the model.
describe('trainingMove', () => {
  it.each([
    [
      'the review runs -> the model',
      { versionProposed: false, proposalClosed: false },
      'model',
    ],
    ['the code part runs, or a retry in it -> code', {}, 'code'],
    [
      'task 4 closed without a version -> code',
      { versionProposed: false, proposedSinceLastMessage: false },
      'code',
    ],
    [
      'a message in the history after propose_version -> the model',
      { proposedSinceLastMessage: false },
      'model',
    ],
    [
      'a message delivered by this step -> the model',
      { messageDelivered: true },
      'model',
    ],
    ['task 6 closed -> the model', { summaryClosed: true }, 'model'],
  ] as const)('%s', (_, change, move) => {
    expect(trainingMove({ ...codeRound, ...change })).toBe(move);
  });
});
