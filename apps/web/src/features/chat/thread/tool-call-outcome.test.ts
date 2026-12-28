import type { BackgroundScript, HistoryEntry } from '@overture-os/contracts';
import { describe, expect, it } from 'vitest';
import {
  feedViewOf,
  type ToolCallArtifact,
} from '@/features/chat/feed/to-feed';
import { feedMessages } from '@/test/feed-messages';
import { fixtureTime, historyEntry } from '@overture-os/contracts/testing';
import { backgroundScript, conversationView } from '@/test/fixtures';
import { outcomeOf } from './tool-call-outcome';

type ToolResult = Extract<HistoryEntry, { kind: 'tool_result' }>['content'];

const FOR_MODEL = 'The script still runs in the background.';

/** What the row of the call `c1` reads, with the call's recorded result and the conversation's background scripts. */
function rowOf({
  tool = 'run_code',
  result = {},
  scripts = [],
}: {
  tool?: string;
  /** `null` — the result came after the read that already marks the call done. */
  result?: Partial<ToolResult> | null;
  scripts?: readonly BackgroundScript[];
}) {
  const view = conversationView({
    scripts: [...scripts],
    entries: [
      historyEntry({
        kind: 'model_answer',
        seq: 1,
        content: {
          text: '',
          toolCalls: [
            { callId: 'c1', tool, server: null, args: {}, state: 'done' },
          ],
        },
      }),
      ...(result === null
        ? []
        : [
            historyEntry({
              kind: 'tool_result',
              seq: 2,
              content: {
                callId: 'c1',
                tool,
                server: null,
                args: {},
                outcome: 'success',
                text: FOR_MODEL,
                output: null,
                startedAt: fixtureTime(1),
                finishedAt: fixtureTime(31),
                ...result,
              },
            }),
          ]),
    ],
  });
  const part = feedMessages(feedViewOf(view))
    .flatMap(({ content }) => (typeof content === 'string' ? [] : content))
    .find((candidate) => candidate.type === 'tool-call');
  if (part === undefined) throw new Error('no tool call in the feed');
  const artifact = part.artifact as ToolCallArtifact;
  return {
    outcome: outcomeOf({ artifact, toolName: part.toolName }),
    text: part.result ?? null,
    output: artifact.output,
    reason: artifact.interruption ?? artifact.refusalReason,
    finishedAt: artifact.finishedAt,
  };
}

/** The script of `c1` that ended long after its call went to the background. */
const finished = (
  end: Partial<Extract<BackgroundScript, { state: 'finished' }>>,
): BackgroundScript =>
  backgroundScript({
    state: 'finished',
    finishedAt: fixtureTime(300),
    outcome: 'success',
    text: null,
    output: null,
    ...end,
  });

describe('the row of a call whose script went to the background', () => {
  // Catches: the text written for the model shown to the user as the result; the script's end that never reaches the
  //   row; the chain's time that grows when the script ends.
  it.each([
    {
      name: 'the script runs',
      row: { scripts: [backgroundScript({})] },
      expected: { outcome: 'background', text: null },
    },
    {
      name: 'a saved script runs',
      row: {
        tool: 'script__a1b2c3_count',
        scripts: [backgroundScript({ title: 'count', script: 'count' })],
      },
      expected: { outcome: 'background', text: null },
    },
    {
      name: 'the script succeeded',
      row: { scripts: [finished({ text: '412', output: 'page 1' })] },
      expected: { outcome: 'success', text: '412', output: 'page 1' },
    },
    {
      name: 'the script returned nothing',
      row: { scripts: [finished({ outcome: 'empty', output: 'page 1' })] },
      expected: { outcome: 'empty', text: null, output: 'page 1' },
    },
    {
      name: 'the script failed',
      row: { scripts: [finished({ outcome: 'tool_error' })] },
      expected: { outcome: 'tool_error', text: null },
    },
    {
      name: 'the script was stopped',
      row: {
        scripts: [
          finished({ outcome: 'interrupted', interruption: 'stopped' }),
        ],
      },
      expected: { outcome: 'interrupted', text: null, reason: 'stopped' },
    },
    {
      name: "another call's script runs",
      row: {
        result: { text: '7', output: 'page 2' },
        scripts: [backgroundScript({ callId: 'other' })],
      },
      expected: { outcome: 'success', text: '7', output: 'page 2' },
    },
    {
      name: 'the server restarted under the call itself',
      row: {
        result: {
          outcome: 'interrupted',
          text: null,
          interruption: 'restarted',
        },
      },
      expected: { outcome: 'interrupted', text: null, reason: 'restarted' },
    },
    {
      name: 'the limit of concurrent scripts refused the call',
      row: {
        result: {
          outcome: 'refused',
          text: null,
          refusalReason: 'code_run_limit',
        },
      },
      expected: { outcome: 'refused', text: null, reason: 'code_run_limit' },
    },
  ] as const)('$name', ({ row, expected }) => {
    expect(rowOf(row)).toEqual({
      output: null,
      reason: null,
      finishedAt: fixtureTime(31),
      ...expected,
    });
  });
});

// Catches: a call that has just ended shown as unknown, with a warning in the console, until its result is read.
it('a call marked done before its result is read still runs', () => {
  expect(rowOf({ result: null }).outcome).toBe('running');
});
