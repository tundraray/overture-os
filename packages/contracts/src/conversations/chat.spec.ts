import { describe, expect, it } from 'vitest';

import type { HistoryEvent } from '../agents/agents';
import { endsTurn, type TurnEndInput } from './chat';

const event = (name: HistoryEvent): TurnEndInput => ({
  kind: 'event',
  content: { event: name },
});

// chat-elements KD-2, Invariant 5: the tools step numbers sources and the feed groups turns by this one rule; a wrong
// row moves a turn's start and the [n] marks lead to the wrong sources.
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
    { name: 'interrupted', entry: event('interrupted'), expected: true },
    { name: 'stopped', entry: event('stopped'), expected: true },
    { name: 'failed', entry: event('failed'), expected: true },
    {
      name: 'stopped_with_parent',
      entry: event('stopped_with_parent'),
      expected: false,
    },
    { name: 'continued', entry: event('continued'), expected: false },
    { name: 'compacted', entry: event('compacted'), expected: false },
    { name: 'a tool result', entry: { kind: 'tool_result' }, expected: false },
    {
      name: 'a user message',
      entry: { kind: 'user_message' },
      expected: false,
    },
  ])('$name → $expected', ({ entry, expected }) => {
    expect(endsTurn(entry)).toBe(expected);
  });
});
