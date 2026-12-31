import type { HistoryEntry } from '../../session/history-entries';
import { providerMessagesOf } from '../step/step-common';

import { withoutRefusedMessages } from './refused-turn';

const LEFT_OUT_TEXT =
  '[A message that stood here was left out: the model declined to answer it.]';

const createdAt = new Date(0);

const said = (seq: number, text: string): HistoryEntry => ({
  seq,
  kind: 'user_message',
  createdAt,
  content: {
    text,
    tools: [],
    sentAt: null,
    files: [],
    mentions: [],
    context: null,
    installationId: null,
  },
});

const failed = (seq: number, reason: string): HistoryEntry => ({
  seq,
  kind: 'event',
  createdAt,
  content: { event: 'failed', reason, model: null },
});

const interrupted = (seq: number): HistoryEntry => ({
  seq,
  kind: 'event',
  createdAt,
  content: { event: 'interrupted', reason: null, model: null },
});

const answer = (seq: number, text: string, calls = false): HistoryEntry => ({
  seq,
  kind: 'model_answer',
  createdAt,
  content: {
    generationId: `g${seq}`,
    text,
    toolCalls: calls
      ? [{ callId: `call-${seq}`, tool: 'search', server: null, args: {} }]
      : [],
    reasoning: [{ text: 'thinks', providerMetadata: null, model: 'm' }],
    firstTokenAt: null,
  },
});

const result = (seq: number, callId: string): HistoryEntry => ({
  seq,
  kind: 'tool_result',
  createdAt,
  content: {
    callId,
    tool: 'search',
    server: null,
    args: {},
    outcome: 'success',
    refusalReason: null,
    refusalDetail: null,
    text: 'found',
    startedAt: null,
    finishedAt: null,
    sources: [],
    file: null,
  },
});

/** The entries as short lines: a text, `+` for an answer that keeps its reasoning. */
const read = (entries: readonly HistoryEntry[]): string[] =>
  withoutRefusedMessages(entries).flatMap((entry) => {
    if (entry.kind === 'event') return [];
    if (entry.kind === 'model_answer') {
      return [
        `${entry.content.text}${entry.content.reasoning?.length === 0 ? '' : '+'}`,
      ];
    }
    if (entry.kind === 'user_message' || entry.kind === 'tool_result') {
      return [entry.content.text ?? ''];
    }

    return [entry.kind];
  });

// Red if a declined message goes with the next request, which is then declined too, or if the turn loses its finished calls.
describe('what the model declined to answer is not sent again', () => {
  it.each<[string, HistoryEntry[], string[]]>([
    [
      'the message of the refused turn only',
      [
        said(1, 'first'),
        answer(2, 'done'),
        said(3, 'declined'),
        failed(4, 'model_refused'),
        said(5, 'next'),
      ],
      ['first', 'done+', LEFT_OUT_TEXT, 'next'],
    ],
    [
      'after calls of the same turn they and their results stay, the reasoning goes',
      [
        said(1, 'declined'),
        answer(2, 'calls', true),
        result(3, 'call-2'),
        failed(4, 'model_refused'),
        said(5, 'next'),
      ],
      [LEFT_OUT_TEXT, 'calls', 'found', 'next'],
    ],
    [
      'a message left without an answer by another failure goes too',
      [
        said(1, 'unanswered'),
        failed(2, 'provider_unavailable'),
        said(3, 'declined'),
        failed(4, 'model_refused'),
      ],
      [LEFT_OUT_TEXT, LEFT_OUT_TEXT],
    ],
    [
      'a message whose answer was cut off goes too',
      [
        said(1, 'cut off'),
        answer(2, 'partial'),
        interrupted(3),
        said(4, 'declined'),
        failed(5, 'model_refused'),
      ],
      [LEFT_OUT_TEXT, 'partial', LEFT_OUT_TEXT],
    ],
    [
      'a message whose answer the model was asked to go on from goes too',
      [
        said(1, 'declined halfway'),
        answer(2, 'partial'),
        {
          seq: 3,
          kind: 'notice',
          createdAt,
          content: { text: 'go on', goesOn: true },
        },
        failed(4, 'model_refused'),
        said(5, 'next'),
      ],
      [LEFT_OUT_TEXT, 'partial', 'notice', 'next'],
    ],
    [
      'any other failure leaves the messages',
      [said(1, 'kept'), failed(2, 'model_error'), said(3, 'next')],
      ['kept', 'next'],
    ],
  ])('%s', (_, entries, expected) => {
    expect(read(entries)).toEqual(expected);
  });

  it('a summary request that ends before the refusal does not carry the message', () => {
    const messages = providerMessagesOf(
      {
        entries: [said(1, 'declined'), failed(2, 'model_refused')],
        lastSeq: 2,
      },
      [said(3, 'next')],
      {
        timeZone: 'UTC',
        startSeq: 0,
        startTools: [],
        reportPathOf: () => null,
        throughSeq: 1,
      },
    );

    expect(messages).toEqual([{ role: 'user', content: LEFT_OUT_TEXT }]);
  });
});
