import { foldCalls } from '../../session/call-state';
import type { HistoryEntry } from '../../session/history-entries';
import {
  closedCallsOfTurn,
  type EndOfTurn,
  type EndOfTurnInput,
  goesOnFromCut,
  endOfTurn,
  noticeContent,
  restsAfterPress,
} from './turn-rules';

// KD-2, end of turn, DC-3, DC-4 (final subagent, design-runtime.md KD-5), Invariant 4, Notes 6: an
// answer without tool calls waits, is refused with a notice, or completes with a report.
const CHILD: EndOfTurnInput = {
  unfinishedChildren: 0,
  pendingChildNotices: 0,
  finalSubagent: null,
  finalSubagentReport: null,
  text: 'my own answer',
  cutOff: false,
  answerFields: [],
};

describe('the end of a turn waits, refuses or completes', () => {
  it.each<[string, EndOfTurnInput, EndOfTurn['kind'], string | null]>([
    [
      'a child with an unfinished child waits',
      { ...CHILD, unfinishedChildren: 1 },
      'wait',
      null,
    ],
    [
      'a child with an undelivered child notice waits',
      { ...CHILD, pendingChildNotices: 1 },
      'wait',
      null,
    ],
    [
      'the final subagent has no report yet: notice',
      { ...CHILD, finalSubagent: 'answer' },
      'notice',
      null,
    ],
    [
      "the final subagent's completed report becomes the session's report",
      {
        ...CHILD,
        finalSubagent: 'answer',
        finalSubagentReport: { status: 'completed', text: 'final report' },
      },
      'complete',
      'final report',
    ],
    [
      'otherwise the answer text is the report',
      CHILD,
      'complete',
      'my own answer',
    ],
  ])('%s', (_, input, kind, report) => {
    const outcome = endOfTurn(input);
    expect(outcome.kind).toBe(kind);
    if (outcome.kind === 'complete') expect(outcome.report).toBe(report);
    if (outcome.kind === 'notice') expect(outcome.text).toContain('"answer"');
  });
});

// agent-harness AC-01.1 (rule), KD-3, DC-1: a cut-off text is never a report; only an agent whose text would
// become its report gets the cut-off notice, the others behave as without the cut.
describe('a cut-off answer is not a report', () => {
  const CUT = { ...CHILD, cutOff: true };
  it.each<[string, EndOfTurnInput, EndOfTurn]>([
    [
      'an agent without an answer subagent gets the cut-off notice',
      CUT,
      {
        kind: 'notice',
        text:
          'Your answer was cut off before its end and is not accepted as your report. ' +
          'Write the report again, shorter, so that it fits in one answer.',
      },
    ],
    [
      "a deep agent ends with its answer subagent's completed report",
      {
        ...CUT,
        finalSubagent: 'answer',
        finalSubagentReport: { status: 'completed', text: 'final report' },
      },
      { kind: 'complete', report: 'final report', document: null },
    ],
  ])('%s', (_, input, outcome) => {
    expect(endOfTurn(input)).toStrictEqual(outcome);
  });
});

// An empty answer once completed a run with nothing to read, or was reminded of a report until the turns ran out.
describe('an empty answer of the model', () => {
  const EMPTY = { ...CHILD, text: ' \n' };
  it.each<[string, EndOfTurnInput, EndOfTurn['kind']]>([
    ['fails a run whose result it would be', EMPTY, 'empty_answer'],
    [
      'fails a run asked for answer fields',
      { ...EMPTY, answerFields: ['finding'] },
      'empty_answer',
    ],
    [
      'fails a run whose final subagent has no report yet',
      { ...EMPTY, finalSubagent: 'answer' },
      'empty_answer',
    ],
    ['waits while a child works', { ...EMPTY, unfinishedChildren: 1 }, 'wait'],
    [
      "completes a run whose result is its final subagent's report",
      {
        ...EMPTY,
        finalSubagent: 'answer',
        finalSubagentReport: { status: 'completed', text: 'final report' },
      },
      'complete',
    ],
  ])('%s', (_, input, kind) => {
    expect(endOfTurn(input).kind).toBe(kind);
  });
});

// uxrd.md MC-15: the history entry carries what the feed line names.
it('the notice entry names the final subagent without a completed report', () => {
  const outcome = endOfTurn({
    ...CHILD,
    finalSubagent: 'answer',
    finalSubagentReport: { status: 'failed', text: null },
  });
  if (outcome.kind !== 'notice')
    throw new Error(`expected a notice, got ${outcome.kind}`);
  expect(outcome.text).toContain('"answer"');
  expect(noticeContent(outcome)).toStrictEqual({
    text: outcome.text,
    missingReport: 'answer',
  });
});

// deep-agents/design-task.md UC-6, AC-21.1 (KD-7): a subagent asked for answer fields finishes only with one JSON
// object holding a non-empty string in each and nothing more; the notice names what is missing and what is extra.
// AC-21.2 — a subagent that never fixes it fails on its maxTurns — is the turn limit of the model step.
describe('a subagent asked for answer fields', () => {
  const FIELDS = { ...CHILD, answerFields: ['finding', 'sources'] };
  const RULE =
    'Your answer must be one JSON object and nothing else, with a non-empty string in each of these fields: finding, sources.';
  it.each<[string, EndOfTurnInput, EndOfTurn]>([
    [
      'finishes with both fields',
      {
        ...FIELDS,
        text: '{"finding":"error growth","sources":"payment logs"}',
      },
      {
        kind: 'complete',
        report: '{"finding":"error growth","sources":"payment logs"}',
        document: null,
      },
    ],
    [
      'gets a notice naming the missing field and the extra one',
      { ...FIELDS, text: '{"finding":"error growth","comment":"none"}' },
      {
        kind: 'notice',
        text: `${RULE} Missing or empty: sources. Not asked for: comment.`,
      },
    ],
    [
      'gets a notice for an empty field',
      { ...FIELDS, text: '{"finding":"error growth","sources":" "}' },
      { kind: 'notice', text: `${RULE} Missing or empty: sources.` },
    ],
    [
      'gets a notice for free text',
      { ...FIELDS, text: 'error growth' },
      { kind: 'notice', text: `${RULE} Your answer is not JSON.` },
    ],
  ])('%s', (_, input, outcome) => {
    expect(endOfTurn(input)).toStrictEqual(outcome);
  });
});

// The repeat rule and the source numbers count from the turn's start: a call of an earlier turn is not a repeat.
describe('the closed calls of the current turn', () => {
  const answer = (seq: number, ...callIds: string[]): HistoryEntry => ({
    seq,
    kind: 'model_answer',
    createdAt: new Date('2026-12-21T10:00:00.000Z'),
    content: {
      text: '',
      toolCalls: callIds.map((callId) => ({
        callId,
        tool: 'search',
        server: 'logs',
        args: { query: 'open incidents' },
      })),
      generationId: `generation-${seq}`,
      firstTokenAt: null,
    },
  });
  const result = (seq: number, callId: string): HistoryEntry => ({
    seq,
    kind: 'tool_result',
    createdAt: new Date('2026-12-21T10:00:00.000Z'),
    content: {
      callId,
      tool: 'search',
      server: 'logs',
      args: { query: 'open incidents' },
      outcome: 'success',
      refusalReason: null,
      refusalDetail: null,
      text: 'none',
      startedAt: null,
      finishedAt: null,
      sources: [],
      file: null,
    },
  });

  it('leaves out the calls of an earlier turn and the open calls', () => {
    const entries = [
      answer(1, 'c1', 'c2'),
      result(2, 'c1'),
      result(3, 'c2'),
      answer(4),
      answer(6, 'c3', 'c4'),
      result(7, 'c3'),
    ];

    const calls = closedCallsOfTurn({ entries, calls: foldCalls(entries) });

    expect(calls.map((call) => call.callId)).toEqual(['c3']);
  });

  // Catches: source numbers that start again at 1 inside one displayed answer.
  it('keeps the calls before a cut-off answer the chat goes on from', () => {
    const entries: HistoryEntry[] = [
      answer(1, 'c1'),
      result(2, 'c1'),
      answer(3),
      {
        seq: 4,
        kind: 'notice',
        createdAt: new Date('2026-12-21T10:00:00.000Z'),
        content: { text: 'go on', goesOn: true },
      },
      answer(5, 'c2'),
      result(6, 'c2'),
    ];

    const calls = closedCallsOfTurn({ entries, calls: foldCalls(entries) });

    expect(calls.map((call) => call.callId)).toEqual(['c1', 'c2']);
  });
});

// Red if a press of a button calls the model in a conversation at rest, or leaves a message of the user unanswered.
describe('a conversation rests after a press', () => {
  const createdAt = new Date('2026-12-30T10:00:00.000Z');
  type Kind = HistoryEntry['kind'];
  const entry = <K extends Kind>(
    kind: K,
    content: Extract<HistoryEntry, { kind: K }>['content'],
  ) => ({ kind, content }) as Pick<HistoryEntry, 'kind' | 'content'>;
  const message = {
    text: 'Look at this',
    tools: [],
    schedule: null,
    sentAt: null,
    files: [],
    mentions: [],
    context: null,
    installationId: null,
  };
  const called = { tool: 'plugin__notes__add_note', server: null, args: {} };
  const event = (
    name: Extract<HistoryEntry, { kind: 'event' }>['content']['event'],
    reason: string | null = null,
  ) => entry('event', { event: name, reason, model: null });
  const answer = (...callIds: string[]) =>
    entry('model_answer', {
      text: 'text',
      toolCalls: callIds.map((callId) => ({ callId, ...called })),
      generationId: 'generation-1',
      firstTokenAt: null,
    });
  const result = (callId: string) =>
    entry('tool_result', {
      callId,
      ...called,
      outcome: 'success',
      refusalReason: null,
      refusalDetail: null,
      text: 'done',
      startedAt: null,
      finishedAt: null,
      sources: [],
      file: null,
    });
  const user = entry('user_message', message);
  const pressOpened = entry('action_call', {
    source: 'button',
    call: {
      callId: 'p1',
      ...called,
      action: { plugin: { key: 'notes', name: 'Notes' }, title: 'Add note' },
    },
  });
  const press = [
    pressOpened,
    entry('tool_confirmation', { callId: 'p1', questionId: 'q1' }),
    entry('tool_decision', { callId: 'p1', approved: true }),
    entry('tool_sent', { callId: 'p1', startedAt: createdAt.toISOString() }),
    result('p1'),
  ];
  const summary = entry('compaction', {
    summary: 'Summary',
    throughSeq: 1,
    tailPreviewChars: null,
  });

  it.each<[string, Pick<HistoryEntry, 'kind' | 'content'>[], boolean]>([
    ['one press after an answer', [user, answer(), ...press], true],
    ['a press in an empty conversation', press, true],
    ['no press at all', [user, answer(), summary], false],
    ['a press the last answer followed', [...press, user, answer()], false],
    [
      'a press after a compaction and service entries',
      [
        answer(),
        event('compacted'),
        summary,
        entry('platform_message', { sections: [], timeZone: null }),
        event('compaction_failed', 'call_failed'),
        ...press,
      ],
      true,
    ],
    [
      'a press after an interrupt',
      [user, event('interrupted'), ...press],
      true,
    ],
    [
      'a press that goes on after a failure',
      [user, event('failed', 'model_error'), event('continued'), ...press],
      true,
    ],
    [
      'a press before a retry',
      [
        user,
        event('failed', 'model_error'),
        event('continued'),
        ...press,
        event('continued', 'retry'),
      ],
      false,
    ],
    ['a message before the press', [answer(), user, ...press], false],
    [
      'a message between the press and its result',
      [answer(), pressOpened, user, result('p1')],
      false,
    ],
    [
      'the end of a background script',
      [answer(), ...press, entry('notice', { text: 'A script has ended.' })],
      false,
    ],
    [
      'the report of a subagent',
      [
        answer(),
        entry('child_report', {
          agentId: 'a1',
          description: 'research',
          status: 'completed',
          reason: null,
          message: null,
          text: 'report',
          document: null,
          toolCalls: 0,
          durationMs: 1,
        }),
        ...press,
      ],
      false,
    ],
    [
      'a call of the model with its result',
      [user, answer('c1'), result('c1'), ...press],
      false,
    ],
  ])('%s', (_, history, expected) => {
    const entries = history.map(
      (written, index) =>
        ({ ...written, seq: index + 1, createdAt }) as HistoryEntry,
    );
    expect(restsAfterPress(entries)).toBe(expected);
  });
});

// Catches: a whole answer whose stream closed at its very end reported as a failure, because the model had nothing to
// add; and an unanswered message of the user passed over in silence.
describe('the answer goes on from a cut-off one', () => {
  const createdAt = new Date('2026-12-21T10:00:00.000Z');
  const goOn: HistoryEntry = {
    seq: 1,
    kind: 'notice',
    createdAt,
    content: { text: 'go on', goesOn: true },
  };
  const summary: HistoryEntry = {
    seq: 2,
    kind: 'compaction',
    createdAt,
    content: { summary: 'Summary', throughSeq: 0, tailPreviewChars: null },
  };
  const compacted: HistoryEntry = {
    seq: 3,
    kind: 'event',
    createdAt,
    content: { event: 'compacted', reason: null, model: null },
  };
  const question: HistoryEntry = {
    seq: 4,
    kind: 'user_message',
    createdAt,
    content: {
      text: 'And the second one?',
      tools: [],
      schedule: null,
      sentAt: '2026-12-21T10:00:00.000Z',
      files: [],
      mentions: [],
      context: null,
      installationId: null,
    },
  };
  it.each<[string, HistoryEntry[], boolean]>([
    ['right after the request', [goOn], true],
    ['after a compaction', [goOn, summary, compacted], true],
    ['not once the user wrote', [goOn, summary, compacted, question], false],
    ['not after a compaction alone', [summary, compacted], false],
  ])('%s', (_, entries, expected) => {
    expect(goesOnFromCut(entries)).toBe(expected);
  });
});
