import {
  type EndOfTurn,
  type EndOfTurnInput,
  endOfTurn,
  noticeContent,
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
      "the final subagent's failed report does not end the session",
      {
        ...CHILD,
        finalSubagent: 'answer',
        finalSubagentReport: { status: 'failed', text: null },
      },
      'notice',
      null,
    ],
    [
      "the final subagent's stopped report does not end the session",
      {
        ...CHILD,
        finalSubagent: 'answer',
        finalSubagentReport: { status: 'stopped', text: null },
      },
      'notice',
      null,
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
          'Your answer was cut off at the output length limit and is not accepted as your report. ' +
          'Write the report again, shorter, so that it fits in one answer.',
      },
    ],
    [
      'an agent with an unfinished child waits',
      { ...CUT, unfinishedChildren: 1 },
      { kind: 'wait' },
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

// uxrd.md MC-15: the history entry carries what the feed line names, and only when it is the notice's reason.
describe('the notice entry', () => {
  it.each<[string, EndOfTurnInput, { missingReport?: string }]>([
    [
      'no completed report of the final subagent: the notice entry names it',
      {
        ...CHILD,
        finalSubagent: 'answer',
        finalSubagentReport: { status: 'failed', text: null },
      },
      { missingReport: 'answer' },
    ],
    [
      'a cut-off answer: the notice entry carries nothing more',
      { ...CHILD, cutOff: true },
      {},
    ],
  ])('%s', (_, input, fields) => {
    const outcome = endOfTurn(input);
    if (outcome.kind !== 'notice')
      throw new Error(`expected a notice, got ${outcome.kind}`);
    expect(noticeContent(outcome)).toStrictEqual({
      text: outcome.text,
      ...fields,
    });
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
