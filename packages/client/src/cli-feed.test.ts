import type { HistoryEntry } from '@overture-os/contracts';
import {
  confirmation,
  conversationView,
  historyEntry,
} from '@overture-os/contracts/testing';
import { describe, expect, it } from 'vitest';

import { feedMessages } from './testing';
import {
  cliStepsOf,
  feedViewOf,
  type FeedMessage,
  type FeedPart,
} from './to-feed';

const partsOf = ({ content }: FeedMessage): readonly FeedPart[] =>
  typeof content === 'string' ? [] : content;

const textsOf = (parts: readonly FeedPart[]) =>
  parts.flatMap((part) => (part.type === 'text' ? [part.text] : []));

const task = historyEntry({ kind: 'task', seq: 1 });

/** The feed of a conversation with Codex. */
const cliFeed = ({
  entries,
  status = 'idle',
  offline = false,
  hasOlder = false,
  decisions = [],
}: {
  entries: HistoryEntry[];
  status?: 'idle' | 'working' | 'awaiting_confirmation';
  offline?: boolean;
  hasOlder?: boolean;
  decisions?: ReturnType<typeof confirmation>[];
}): FeedMessage[] =>
  feedMessages(
    feedViewOf(
      conversationView({
        entries,
        hasOlder,
        decisions,
        chat: {
          ...conversationView().chat,
          status,
          cli: {
            executor: 'codex',
            placeId: 'p1',
            model: null,
            effort: null,
            costUsd: null,
            offline,
            closed: null,
          },
        },
      }),
    ),
  );

const call = (callId: string, tool: string, args: unknown) => ({
  callId,
  tool,
  server: null,
  args,
  state: 'done' as const,
});

const startsSubagent = historyEntry({
  kind: 'model_answer',
  seq: 2,
  content: {
    text: '',
    toolCalls: [call('s1', 'cli_agent', { task: 'Check the tests' })],
  },
});
const subagentWorks = historyEntry({
  kind: 'model_answer',
  seq: 3,
  content: {
    text: 'Looking at the tests',
    parentCallId: 's1',
    toolCalls: [call('n1', 'cli_command', { command: 'npm test' })],
  },
});
const mainAnswer = historyEntry({
  kind: 'model_answer',
  seq: 4,
  content: { text: 'The answer', toolCalls: [] },
});
const subagentAnswers = historyEntry({
  kind: 'model_answer',
  seq: 5,
  content: { text: 'Tests pass', parentCallId: 's1', toolCalls: [] },
});

describe('the feed of a CLI', () => {
  // Catches: a sub-agent's text read as the conversation's answer, or its call lost; the turn closed under a sub-agent
  // left in the background.
  it('keeps a sub-agent inside its call and the turn open until it ends', () => {
    const working = cliFeed({
      entries: [task, startsSubagent, subagentWorks, mainAnswer],
      status: 'working',
    }).at(-1);
    expect(working?.status).toEqual({ type: 'running' });

    const messages = cliFeed({
      entries: [
        task,
        startsSubagent,
        subagentWorks,
        mainAnswer,
        subagentAnswers,
        historyEntry({
          kind: 'tool_result',
          seq: 6,
          content: {
            ...call('s1', 'cli_agent', { task: 'Check the tests' }),
            text: 'Tests pass',
          },
        }),
      ],
    });
    const turn = messages.at(-1);
    if (turn === undefined) throw new Error('no turn in the feed');
    expect(turn.metadata.custom).toMatchObject({ answerSeq: 4 });
    expect(textsOf(partsOf(turn))).toEqual(['The answer']);
    const steps = partsOf(turn).flatMap((part) =>
      part.type === 'tool-call' ? cliStepsOf(part) : [],
    );
    expect(textsOf(steps)).toEqual(['Looking at the tests']);
    expect(steps).toContainEqual(
      expect.objectContaining({ type: 'tool-call', toolName: 'cli_command' }),
    );
  });

  // Catches: a turn that reads as finished while its sub-agent waits for a permission.
  it("goes on while a sub-agent's permission waits", () => {
    const turn = cliFeed({
      entries: [task, startsSubagent, subagentWorks],
      status: 'awaiting_confirmation',
      decisions: [
        confirmation({
          decisionId: 'd1',
          agentId: 'root',
          callId: 'n1',
          kind: 'agents.cli_permission',
          tool: 'cli_command',
          server: null,
          args: { command: 'npm test' },
          content: { subject: 'command', target: 'npm test', session: 'none' },
        }),
      ],
    }).at(-1);
    expect(turn?.status).toEqual({ type: 'running' });
  });

  // Catches: the note of completeness in the middle of a history whose start is not read, or the line of the lost
  // connection above the turn it speaks of.
  it('opens with the note of completeness and ends with the lost connection', () => {
    const entries = [task, startsSubagent];
    const linesOf = (messages: FeedMessage[]) =>
      messages.map((message) =>
        partsOf(message).flatMap((part) =>
          part.type === 'data-cli-line' ? [part.data] : [],
        ),
      );
    const whole = linesOf(
      cliFeed({ entries, status: 'working', offline: true }),
    );
    expect(whole.at(0)).toEqual([{ line: 'completeness' }]);
    expect(whole.at(-1)).toEqual([{ line: 'offline' }]);
    expect(linesOf(cliFeed({ entries, hasOlder: true })).flat()).toEqual([]);
  });

  // Catches: a failure that loses the time the limit is lifted, or a blocked message shown as a failed reply.
  it('tells a failed turn from a message the hook blocked', () => {
    const failed = (content: { reason: string; [key: string]: string }) =>
      cliFeed({
        entries: [
          task,
          historyEntry({
            kind: 'event',
            seq: 2,
            content: { event: 'failed', model: null, ...content },
          }),
        ],
      }).at(-1);
    const resetAt = '2026-12-30T18:00:00.000Z';
    expect(failed({ reason: 'cli_limit', resetAt })?.status).toMatchObject({
      type: 'incomplete',
      error: { reason: 'cli_limit', resetAt },
    });
    const blocked = failed({
      reason: 'cli_hook_blocked',
      detail: 'No secrets',
    });
    expect(blocked?.status?.type).not.toBe('incomplete');
    expect(blocked === undefined ? [] : partsOf(blocked)).toContainEqual(
      expect.objectContaining({
        type: 'data-event',
        data: expect.objectContaining({ detail: 'No secrets' }) as unknown,
      }),
    );
  });
});
