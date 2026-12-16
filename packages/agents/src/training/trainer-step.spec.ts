import type { HistoryEntry } from '../session/history-entries';
import { lastAnswerText } from './trainer-step';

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
    generationId: 'generation-1',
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
