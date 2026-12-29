import type { HistoryEntry } from '@overture-os/contracts';
import { historyEntry } from '@overture-os/contracts/testing';
import { describe, expect, it } from 'vitest';
import {
  applyDraftPart,
  draftAfterRead,
  reasoningTimesAfterRead,
  type Draft,
  type DraftPart,
} from './draft';

/** A draft with only the answer's text, as a text part at offset 0 makes it. */
const answerDraft = (text: string): Draft => ({
  text,
  reasoning: '',
  generationId: 'generation-1',
  textAt: 0,
  reasoningAt: null,
  calls: [],
});

/** A draft with only tool calls being written: `[callId, tool, args]`, each started at 5. */
const callDraft = (
  ...calls: ReadonlyArray<[callId: string, tool: string, args: string]>
): Draft => ({
  text: '',
  reasoning: '',
  generationId: 'generation-1',
  textAt: null,
  reasoningAt: null,
  calls: calls.map(([callId, tool, args]) => ({ callId, tool, args, at: 5 })),
});

// A part delivered twice or after a gap neither doubles nor loses text, and the answer's first part keeps the
// reasoning before it.
describe('applyDraftPart', () => {
  it.each<{
    name: string;
    draft: Draft | null;
    part: DraftPart extends infer P
      ? P extends unknown
        ? Omit<P, 'at'>
        : never
      : never;
    expected: Draft | null;
  }>([
    {
      name: 'offset 0 in the middle of an answer starts it anew',
      draft: answerDraft('Hello'),
      part: {
        generationId: 'generation-1',
        kind: 'text',
        offset: 0,
        text: 'Again',
      },
      expected: {
        text: 'Again',
        reasoning: '',
        generationId: 'generation-1',
        textAt: 7,
        reasoningAt: null,
        calls: [],
      },
    },
    {
      name: 'offset equal to the length appends',
      draft: answerDraft('Hello'),
      part: {
        generationId: 'generation-1',
        kind: 'text',
        offset: 5,
        text: ', world',
      },
      expected: answerDraft('Hello, world'),
    },
    {
      name: 'a part after a gap is dropped',
      draft: answerDraft('Hello'),
      part: {
        generationId: 'generation-1',
        kind: 'text',
        offset: 9,
        text: 'there',
      },
      expected: answerDraft('Hello'),
    },
    {
      name: 'reasoning at offset 0 starts the draft with the reasoning',
      draft: null,
      part: {
        generationId: 'generation-1',
        kind: 'reasoning',
        offset: 0,
        text: 'Check the logs',
      },
      expected: {
        text: '',
        reasoning: 'Check the logs',
        generationId: 'generation-1',
        textAt: null,
        reasoningAt: 7,
        calls: [],
      },
    },
    {
      name: "the answer's first part keeps the reasoning",
      draft: {
        text: '',
        reasoning: 'Check the logs',
        generationId: 'generation-1',
        textAt: null,
        reasoningAt: 3,
        calls: [],
      },
      part: {
        generationId: 'generation-1',
        kind: 'text',
        offset: 0,
        text: 'Found',
      },
      expected: {
        text: 'Found',
        reasoning: 'Check the logs',
        generationId: 'generation-1',
        textAt: 7,
        reasoningAt: 3,
        calls: [],
      },
    },
    {
      name: 'new reasoning at offset 0 starts only the reasoning',
      draft: {
        text: 'Found',
        reasoning: 'Check the logs',
        generationId: 'generation-1',
        textAt: 4,
        reasoningAt: 3,
        calls: [],
      },
      part: {
        generationId: 'generation-1',
        kind: 'reasoning',
        offset: 0,
        text: 'Now metrics',
      },
      expected: {
        text: 'Found',
        reasoning: 'Now metrics',
        generationId: 'generation-1',
        textAt: 4,
        reasoningAt: 7,
        calls: [],
      },
    },
    {
      name: 'reasoning at its own length appends while the answer has text',
      draft: {
        text: 'Found',
        reasoning: 'Check',
        generationId: 'generation-1',
        textAt: 4,
        reasoningAt: 3,
        calls: [],
      },
      part: {
        generationId: 'generation-1',
        kind: 'reasoning',
        offset: 5,
        text: ' the logs',
      },
      expected: {
        text: 'Found',
        reasoning: 'Check the logs',
        generationId: 'generation-1',
        textAt: 4,
        reasoningAt: 3,
        calls: [],
      },
    },
    {
      name: "reasoning after a gap in its own kind is dropped, even at the answer's length",
      draft: {
        text: 'Found it',
        reasoning: 'Check',
        generationId: 'generation-1',
        textAt: 4,
        reasoningAt: 3,
        calls: [],
      },
      part: {
        generationId: 'generation-1',
        kind: 'reasoning',
        offset: 8,
        text: 'logs',
      },
      expected: {
        text: 'Found it',
        reasoning: 'Check',
        generationId: 'generation-1',
        textAt: 4,
        reasoningAt: 3,
        calls: [],
      },
    },
    {
      // Each call's arguments gather by its id.
      name: "a new call's first part joins after the calls being written",
      draft: callDraft(['c1', 'create_app', '{"name"']),
      part: {
        generationId: 'generation-1',
        kind: 'tool_args',
        callId: 'c2',
        tool: 'edit_app',
        offset: 0,
        text: '{"app',
      },
      expected: {
        ...callDraft(['c1', 'create_app', '{"name"']),
        calls: [
          { callId: 'c1', tool: 'create_app', args: '{"name"', at: 5 },
          { callId: 'c2', tool: 'edit_app', args: '{"app', at: 7 },
        ],
      },
    },
    {
      name: "a call's part at its length appends to that call only",
      draft: callDraft(
        ['c1', 'create_app', '{"name"'],
        ['c2', 'edit_app', '{"app'],
      ),
      part: {
        generationId: 'generation-1',
        kind: 'tool_args',
        callId: 'c1',
        tool: 'create_app',
        offset: 7,
        text: ':"Errors"}',
      },
      expected: callDraft(
        ['c1', 'create_app', '{"name":"Errors"}'],
        ['c2', 'edit_app', '{"app'],
      ),
    },
    {
      name: "a call's part after a gap is dropped",
      draft: callDraft(['c1', 'create_app', '{"name"']),
      part: {
        generationId: 'generation-1',
        kind: 'tool_args',
        callId: 'c1',
        tool: 'create_app',
        offset: 12,
        text: 'rors"}',
      },
      expected: callDraft(['c1', 'create_app', '{"name"']),
    },
  ])('$name', ({ draft, part, expected }) => {
    expect(applyDraftPart(draft, { ...part, at: 7 })).toEqual(expected);
  });
});

describe('draftAfterRead', () => {
  // A read that was on the way while the next model call began streaming: it brings the earlier call's answer, which
  // must not wipe the new call's draft; the answer of the draft's own call replaces it.
  it.each<{ name: string; storedGeneration: string; kept: boolean }>([
    {
      name: 'an answer of another model call keeps the draft',
      storedGeneration: 'generation-earlier',
      kept: true,
    },
    {
      name: "the answer of the draft's own model call replaces it",
      storedGeneration: 'generation-1',
      kept: false,
    },
  ])('a read with new entries: $name', ({ storedGeneration, kept }) => {
    const draft = answerDraft('Next answer');
    const stored = historyEntry({
      kind: 'model_answer',
      seq: 2,
      content: { generationId: storedGeneration },
    });

    expect(
      draftAfterRead({
        draftAtStart: null,
        draft,
        added: [stored],
        status: 'idle',
      }),
    ).toBe(kept ? draft : null);
  });
});

// Catches: the live reasoning's duration lost when its stored step
//   replaces the draft, or put under the wrong answer (an answer without reasoning, a later one), or a duration shown
//   for a reasoning the feed never saw live.
describe('reasoningTimesAfterRead', () => {
  const draft = (over: Partial<Draft>): Draft => ({
    text: '',
    reasoning: 'Check',
    generationId: 'generation-1',
    textAt: null,
    reasoningAt: 1_000,
    calls: [],
    ...over,
  });
  const answer = (seq: number, reasoning: string | null): HistoryEntry =>
    historyEntry({ kind: 'model_answer', seq, content: { reasoning } });
  const kept = new Map([[2, { startedAt: 10, completedAt: 20 }]]);

  it.each([
    {
      name: 'reasoning then text: until the text, under the first new answer with reasoning',
      draft: draft({ text: 'Found', textAt: 7_000 }),
      added: [answer(5, null), answer(6, 'Check'), answer(7, 'Again')],
      expected: [
        [2, { startedAt: 10, completedAt: 20 }],
        [6, { startedAt: 1_000, completedAt: 7_000 }],
      ],
    },
    {
      name: 'reasoning without text: until the read',
      draft: draft({}),
      added: [answer(5, 'Check')],
      expected: [
        [2, { startedAt: 10, completedAt: 20 }],
        [5, { startedAt: 1_000, completedAt: 9_000 }],
      ],
    },
    {
      name: 'no reasoning seen live',
      draft: draft({ reasoning: '', reasoningAt: null, text: 'Hi', textAt: 3 }),
      added: [answer(5, 'Check')],
      expected: [[2, { startedAt: 10, completedAt: 20 }]],
    },
    {
      name: 'no new answer with reasoning',
      draft: draft({}),
      added: [answer(5, null)],
      expected: [[2, { startedAt: 10, completedAt: 20 }]],
    },
  ])('$name', ({ draft: live, added, expected }) => {
    expect([
      ...reasoningTimesAfterRead({
        times: kept,
        draft: live,
        added,
        now: 9_000,
      }),
    ]).toEqual(expected);
  });
});
