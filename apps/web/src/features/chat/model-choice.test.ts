import type { MyModel, ReasoningLevel } from '@overture-os/contracts';
import { describe, expect, it } from 'vitest';
import { choiceFor, pickerPlace, type PickerPlace } from './model-choice';

const row = (model: string, reasoning: boolean): MyModel => ({
  model,
  name: model,
  unavailableReason: null,
  spentUsd: 0,
  quotaUsd: null,
  remainingUsd: null,
  exhausted: false,
  reasoning,
});

const MODELS = [
  row('anthropic/claude-sonnet-4-5', true),
  row('anthropic/claude-haiku-4-5', false),
];

// turn-context KD-1, AC-02.5: the level travels with the model; a level above `off` for a model without the reasoning
// mark would be refused by the server (`reasoning_not_supported`). One rule for a started and a new conversation.
describe('choiceFor', () => {
  it.each<[string, string, ReasoningLevel, ReasoningLevel]>([
    [
      'a model without the mark drops the current level to off',
      'anthropic/claude-haiku-4-5',
      'high',
      'off',
    ],
    [
      'a model with the mark keeps the current level',
      'anthropic/claude-sonnet-4-5',
      'medium',
      'medium',
    ],
    [
      'a model missing from the list is off',
      'google/gemini-2.5-flash',
      'high',
      'off',
    ],
  ])('%s', (_, model, level, expected) => {
    expect(choiceFor(MODELS, model, level)).toEqual({
      model,
      reasoning: expected,
    });
  });
});

// trainer-continue KD-4, Invariant 3, AC-09.2: the button stands only where the employee writes; the skeleton only
// while that conversation's view is unread — never forever on an agent page or a sub-agent's tab.
describe('pickerPlace', () => {
  const thread = { kind: 'thread' } as const;
  const agent = { kind: 'agent' } as const;
  it.each<[string, Parameters<typeof pickerPlace>[0], PickerPlace]>([
    ['the view is not read yet', { view: null }, 'skeleton'],
    ['there is no feed store', null, 'none'],
    ['the view has no chat (agent page)', { view: agent }, 'none'],
    ['the view has a chat', { view: thread }, 'button'],
  ])('%s', (_, feed, expected) => {
    expect(pickerPlace(feed)).toBe(expected);
  });
});
