import type { CompactionFailureReason } from '@overture-os/contracts';

import type {
  HistoryEntry,
  RequestStart,
  RequestTool,
} from '../../session/history-entries';

import {
  compactionFailureOutcome,
  compactionThreshold,
  historyFacts,
  requestEstimate,
  stepWork,
  summaryFailure,
  summaryRequestOf,
  type StepWork,
  type SummaryRequest,
} from './compaction-rules';

const createdAt = new Date('2026-12-05T10:00:00Z');

function startOf(prompt: string, tools: RequestTool[] = []): RequestStart {
  return { tools, prompt, sections: [], timeZone: 'UTC', seq: 0 };
}

function answer(seq: number): HistoryEntry {
  return {
    seq,
    kind: 'model_answer',
    createdAt,
    content: {
      text: 'ok',
      toolCalls: [],
      generationId: 'generation-1',
      firstTokenAt: null,
    },
  };
}

function compaction(
  seq: number,
  tailPreviewChars: number | null = null,
): HistoryEntry {
  return {
    seq,
    kind: 'compaction',
    createdAt,
    content: { summary: 'summary', throughSeq: 0, tailPreviewChars },
  };
}

function failure(seq: number): HistoryEntry {
  return {
    seq,
    kind: 'event',
    createdAt,
    content: {
      event: 'compaction_failed',
      reason: 'empty_summary',
      model: null,
    },
  };
}

/** The failure of a compaction the user asked for (context-compaction KD-9). */
function manualFailure(seq: number): HistoryEntry {
  return {
    seq,
    kind: 'event',
    createdAt,
    content: {
      event: 'compaction_failed',
      reason: 'call_failed',
      model: null,
      manual: true,
    },
  };
}

function compacted(seq: number): HistoryEntry {
  return {
    seq,
    kind: 'event',
    createdAt,
    content: { event: 'compacted', reason: null, model: null },
  };
}

function trainerNotice(seq: number): HistoryEntry {
  return {
    seq,
    kind: 'notice',
    createdAt,
    content: { text: 'The training round ended.', trainingRound: null },
  };
}

function platformMessage(seq: number): HistoryEntry {
  return {
    seq,
    kind: 'platform_message',
    createdAt,
    content: {
      sections: [{ key: 'tasks', text: 'Your task list: empty', gone: false }],
      timeZone: null,
    },
  };
}

/** A tool result with the given text. */
function toolResult(seq: number, text: string): HistoryEntry {
  return {
    seq,
    kind: 'tool_result',
    createdAt,
    content: {
      callId: 'call-1',
      tool: 'read_page',
      server: null,
      args: {},
      outcome: 'success',
      refusalReason: null,
      refusalDetail: null,
      text,
      startedAt: null,
      finishedAt: null,
      sources: [],
      file: null,
    },
  };
}

/** A message whose content serializes to exactly `bytes` UTF-8 bytes. */
function message(seq: number, bytes: number): HistoryEntry {
  const empty = JSON.stringify({ text: '', agentId: 'x' }).length;
  return {
    seq,
    kind: 'agent_message',
    createdAt,
    content: { text: 'a'.repeat(bytes - empty), agentId: 'x' },
  };
}

// context-window design-core.md KD-3, AC-02.1, AC-02.2: the threshold is 90% of the model's window, rounded up to a
// whole token, and 200 000 tokens for a model with no window.
describe('the compaction threshold is 90% of the model window', () => {
  it.each<[string, number | null, number]>([
    ['window 1000', 1000, 900],
    ['window 1001 rounds up', 1001, 901],
    ['window 70 (no floating-point excess)', 70, 63],
    ['no window', null, 200_000],
  ])('%s -> %s', (_, window, threshold) => {
    expect(compactionThreshold(window)).toBe(threshold);
  });
});

// context-compaction KD-2, AC-01.3, AC-01.4: the provider's count of the last call, the bytes of what came after it
// (its answer included) and of the step's own entries, four bytes a token, plus the room for the answer.
describe('the request estimate counts the last call, the new entries and the answer room', () => {
  const bytes = (entry: HistoryEntry): number =>
    JSON.stringify(entry.content).length;
  // `message(n, 400)` is 100 tokens; the answer entry's own bytes are counted too.
  const answerTokens = Math.ceil(bytes(answer(2)) / 4);
  it.each<[string, number | null, HistoryEntry[], number, number]>([
    [
      'the count, the answer of the last call and an entry after it',
      5_000,
      [message(1, 400), answer(2), message(3, 400)],
      1_000,
      5_000 + answerTokens + 100 + 1_000,
    ],
    [
      'no count after a compaction: every entry the model reads',
      null,
      [compaction(4), message(5, 400), message(6, 800)],
      16_000,
      Math.ceil(bytes(compaction(4)) / 4) + 100 + 200 + 16_000,
    ],
    [
      'a tail tool result of the last compaction counts by its preview, as the call shows it (KD-5)',
      null,
      [toolResult(1, 'a'.repeat(4_000)), compaction(2, 100)],
      0,
      Math.ceil(
        (bytes(
          toolResult(1, `${'a'.repeat(100)}\nresult cut by 3900 characters`),
        ) +
          bytes(compaction(2, 100))) /
          4,
      ),
    ],
  ])('%s', (_, lastInputTokens, entries, outputRoom, estimate) => {
    expect(
      requestEstimate({
        lastInputTokens,
        entries,
        start: startOf(''),
        outputRoom,
      }),
    ).toBe(estimate);
  });

  it('does not count the internal procedure journal as model input', () => {
    const operation: HistoryEntry = {
      seq: 2,
      kind: 'procedure_operation',
      createdAt,
      content: {
        procedureCallId: 'parent',
        operationId: 'collect',
        call: {
          callId: 'call-1',
          tool: 'script__collect',
          server: null,
          args: {},
        },
      },
    };
    const input = {
      lastInputTokens: null,
      start: startOf(''),
      outputRoom: 1000,
    };
    expect(
      requestEstimate({
        ...input,
        entries: [answer(1), operation, toolResult(3, 'x'.repeat(8000))],
      }),
    ).toBe(requestEstimate({ ...input, entries: [answer(1)] }));
  });

  // Red if a conversation with long instructions, skills or tools calls the model past the threshold after a compaction,
  // pays for the start twice once the provider has counted it, or counts a loaded tool besides the result that opened it.
  it.each<[string, number | null, number]>([
    [
      'without a count the text of the start and its ordinary tools are counted',
      null,
      200,
    ],
    ['a count holds the start already', 5_000, 5_000],
  ])('%s', (_, lastInputTokens, expected) => {
    expect(
      requestEstimate({
        lastInputTokens,
        entries: [answer(1)],
        start: startOf('a'.repeat(790), [
          { name: 'look', description: 'Look', schema: '{}', loaded: false },
          {
            name: 'search',
            description: 'x'.repeat(400),
            schema: '{}',
            loaded: true,
          },
        ]),
        outputRoom: 1_000,
      }),
    ).toBe(expected + answerTokens + 1_000);
  });
});

// context-compaction KD-1, «Как шаг выбирает работу»; AC-01.1, AC-01.2, AC-05.1, AC-05.3, AC-06.3: one row a branch,
// the facts read from the history after the last model answer and the last compaction.
describe('the step chooses a model call, a compaction or a failure', () => {
  const COMPACTED = [answer(1), compaction(2), compacted(3)];
  it.each<[string, number, boolean, HistoryEntry[], StepWork]>([
    [
      'nothing new after the compaction, the request at the threshold: fails',
      900,
      false,
      COMPACTED,
      'overflow',
    ],
    [
      'nothing new after the compaction, an overflow after it: fails',
      899,
      true,
      COMPACTED,
      'overflow',
    ],
    [
      'nothing new after the compaction, below the threshold: calls the model',
      899,
      false,
      COMPACTED,
      'model',
    ],
    [
      'a trainer notice after the compaction, the request at the threshold: compacts again',
      900,
      false,
      [...COMPACTED, trainerNotice(4)],
      'compaction',
    ],
    [
      'an overflow with no compaction after it: compacts below the threshold',
      899,
      true,
      [compaction(1), answer(2)],
      'compaction',
    ],
    [
      'only an event and a platform message after the summary at the threshold: no room to free',
      900,
      false,
      [compaction(1), compacted(2), platformMessage(3)],
      'overflow',
    ],
    [
      'one token below the threshold: calls the model',
      899,
      false,
      [answer(1)],
      'model',
    ],
    ['exactly the threshold: compacts', 900, false, [answer(1)], 'compaction'],
    [
      'a failed compaction since the last answer: calls the model',
      900,
      false,
      [compaction(1), answer(2), failure(3)],
      'model',
    ],
    [
      'a failed compaction before the last answer: compacts',
      900,
      false,
      [answer(1), failure(2), answer(3)],
      'compaction',
    ],
    // KD-9: a manual failure is in no fact, so it does not keep the next step on the whole history.
    [
      'a manual failure since the last answer: compacts',
      900,
      false,
      [answer(1), manualFailure(2)],
      'compaction',
    ],
  ])('%s', (_, estimate, overflowed, entries, work) => {
    expect(
      stepWork({
        estimate,
        threshold: 900,
        overflowed,
        ...historyFacts(entries),
      }),
    ).toBe(work);
  });
});

// A summary asked by the whole request must not overflow the window itself; a shorter request without need pays again
// for a history the provider has in its cache.
describe('the summary is asked by the ordinary request while it fits the window', () => {
  it.each<[string, number, number | null, boolean, SummaryRequest]>([
    ['exactly the window with the ask', 940, 1_000, false, 'ordinary'],
    ['one token over the window', 941, 1_000, false, 'separate'],
    ['the overflow mark, far below the window', 100, 1_000, true, 'separate'],
    ['a model without a window', 1_000_000, null, false, 'ordinary'],
    [
      'a model without a window, the overflow mark',
      100,
      null,
      true,
      'separate',
    ],
  ])('%s', (_, estimate, window, overflowed, expected) => {
    expect(
      summaryRequestOf({ estimate, askTokens: 60, window, overflowed }),
    ).toBe(expected);
  });
});

// Catches: the history replaced by an empty summary or by the first part of a cut-off one, and a paid whole summary
// thrown away for its form.
describe('a summary replaces the history only when it is whole', () => {
  it.each<[string, string, boolean, CompactionFailureReason | null]>([
    ['a whole text without headings', 'The invoices are found.', false, null],
    ['a cut-off text', 'Goal\nFind the inv', true, 'call_failed'],
    ['a whitespace text', ' \n\t\n', false, 'empty_summary'],
    ['a cut-off empty text', '', true, 'empty_summary'],
  ])('%s', (_, text, cutOff, reason) => {
    expect(summaryFailure({ text, cutOff })).toBe(reason);
  });
});

// context-compaction KD-7, Flow 2; AC-05.2, AC-05.4, AC-06.2: a failure in a row counts from the last compaction; the
// third in a row and any of a forced compaction end the agent.
describe('a failed compaction writes its event or ends the agent', () => {
  it.each<[string, HistoryEntry[], boolean, 'event' | 'fail']>([
    ['the first failure', [compaction(1), answer(2)], false, 'event'],
    [
      'the second failure in a row',
      [compaction(1), answer(2), failure(3), answer(4)],
      false,
      'event',
    ],
    [
      'the third failure in a row',
      [compaction(1), failure(2), answer(3), failure(4), answer(5)],
      false,
      'fail',
    ],
    [
      'failures before the last compaction do not count',
      [failure(1), failure(2), compaction(3), answer(4)],
      false,
      'event',
    ],
    // KD-9, AC-07.4: an ordinary, a manual and an ordinary failure are two in a row, not three.
    [
      'a manual failure between two ordinary ones does not count',
      [compaction(1), failure(2), answer(3), manualFailure(4), answer(5)],
      false,
      'event',
    ],
    ['a forced compaction, the first failure', [answer(1)], true, 'fail'],
  ])('%s', (_, entries, forced, outcome) => {
    expect(
      compactionFailureOutcome({
        failuresSinceCompaction: historyFacts(entries).failuresSinceCompaction,
        forced,
      }),
    ).toBe(outcome);
  });
});
