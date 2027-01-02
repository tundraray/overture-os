import { describe, expect, it } from 'vitest';

import type { HistoryEvent } from '../agents/agents';

import {
  endsTurn,
  turnActivityIds,
  type TurnActivityInput,
  type TurnEndInput,
} from './chat';

const event = (name: HistoryEvent): TurnEndInput => ({
  kind: 'event',
  content: { event: name },
});

describe('endsTurn — a history entry ends an agent turn', () => {
  it.each<{ name: string; entry: TurnEndInput; expected: boolean }>([
    {
      name: 'an answer without tool calls',
      entry: { kind: 'model_answer', content: { toolCalls: [] } },
      expected: true,
    },
    {
      name: 'an answer with a tool call',
      entry: { kind: 'model_answer', content: { toolCalls: [{}] } },
      expected: false,
    },
    {
      name: "an answer of a CLI's sub-agent",
      entry: {
        kind: 'model_answer',
        content: { toolCalls: [], parentCallId: 'call-1' },
      },
      expected: false,
    },
    { name: 'stopped', entry: event('stopped'), expected: true },
    {
      name: 'stopped_with_parent',
      entry: event('stopped_with_parent'),
      expected: false,
    },
    {
      name: 'a user message',
      entry: { kind: 'user_message' },
      expected: false,
    },
  ])('$name → $expected', ({ entry, expected }) => {
    expect(endsTurn(entry)).toBe(expected);
  });
});

// Red if a turn loses or repeats one of its activities, forgets the activity whose time began it, or names one it is
// not about.
describe('turnActivityIds — the activities a turn is about', () => {
  const marked = (activityId?: string): TurnActivityInput => ({
    kind: 'tool_result',
    content: { activityId },
  });

  it.each<{
    name: string;
    entries: TurnActivityInput[];
    expected: string[];
  }>([
    {
      name: 'two activities, one of them twice',
      entries: [
        { kind: 'user_message', content: {} },
        marked('deliveries'),
        marked('rules'),
        marked('deliveries'),
        { kind: 'model_answer' },
      ],
      expected: ['deliveries', 'rules'],
    },
    {
      name: 'the time of one, and a record in another',
      entries: [
        { kind: 'user_message', content: { trackerTaskId: 'deliveries' } },
        marked('rules'),
        { kind: 'model_answer' },
      ],
      expected: ['deliveries', 'rules'],
    },
    {
      name: 'calls without a mark',
      entries: [
        { kind: 'task', content: {} },
        marked(),
        { kind: 'model_answer' },
      ],
      expected: [],
    },
  ])('$name → $expected', ({ entries, expected }) => {
    expect(turnActivityIds(entries)).toEqual(expected);
  });
});
