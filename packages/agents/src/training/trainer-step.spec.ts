import type { HistoryEntry } from '../session/history-entries';
import { lastAnswerText, trainingMove } from './trainer-step';

/** The round's code part runs: a version proposed, task 6 open, no message of the user after it. */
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

const AT = new Date('2026-01-01T00:00:00.000Z');
const answer = (seq: number, text: string, closes = false): HistoryEntry => ({
  seq,
  kind: 'model_answer',
  createdAt: AT,
  content: {
    text,
    toolCalls: closes
      ? [{ callId: `c${seq}`, tool: 'task_update', server: null, args: {} }]
      : [],
    firstTokenAt: null,
  },
});

// design-training.md, Flow 2: the explanation of a training without a version is the trainer's report.
// Catches: an empty report (and the training tab's bare "nothing to improve") when the closing answer holds only the call.
describe('lastAnswerText', () => {
  it.each([
    [
      'the closing answer has text -> its text',
      [answer(1, 'Findings'), answer(2, 'Nothing to improve', true)],
      'Nothing to improve',
    ],
    [
      'the closing answer holds only the call -> the answer before it',
      [answer(1, 'Nothing to improve'), answer(2, '', true)],
      'Nothing to improve',
    ],
    ['no answer has text -> empty', [answer(1, '', true)], ''],
  ] as const)('%s', (_, entries, text) => {
    expect(lastAnswerText({ entries, lastSeq: entries.length })).toBe(text);
  });
});
