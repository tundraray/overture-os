import { describe, expect, it } from 'vitest';

import type { MyModel, ReasoningLevel } from '@overture-os/contracts';

import { choiceFor, modelMenu } from './model-choice';

const row = (model: string, reasoning: boolean): MyModel => ({
  model,
  name: model,
  unavailableReason: null,
  spentUsd: 0,
  quotaUsd: null,
  remainingUsd: null,
  exhausted: false,
  toolCalling: true,
  description: null,
  main: false,
  reasoningLevels: reasoning ? ['low', 'medium', 'high'] : [],
});

const MODELS = [
  row('anthropic/claude-sonnet-4-5', true),
  row('anthropic/claude-haiku-4-5', false),
];

describe('choiceFor', () => {
  it.each<[string, string, ReasoningLevel, ReasoningLevel]>([
    [
      'a model without levels drops the current level to off',
      'anthropic/claude-haiku-4-5',
      'high',
      'off',
    ],
    [
      'a model with the level keeps it',
      'anthropic/claude-sonnet-4-5',
      'high',
      'high',
    ],
    [
      'a model without the level takes its recommended level',
      'anthropic/claude-sonnet-4-5',
      'max',
      'medium',
    ],
  ])('%s', (_, model, level, expected) => {
    expect(choiceFor(MODELS, model, level)).toEqual({
      model,
      reasoning: expected,
    });
  });
});

const menuRow = (model: string, fields: Partial<MyModel> = {}): MyModel => ({
  ...row(model, false),
  ...fields,
});

/** The menu as names: an unavailable model as `name (reason)`. */
function menuNames(models: MyModel[], current: string | null) {
  const names = (rows: ReturnType<typeof modelMenu>['main']) =>
    rows.map(({ model, reason }) =>
      reason === null ? model.model : `${model.model} (${reason})`,
    );

  const menu = modelMenu(models, current);
  return { main: names(menu.main), others: names(menu.others) };
}

// main models on top by name, the rest in «More
// models»; without main models everything is the list on top; a disabled model is gone unless it is the conversation's,
// which stands first; a model without tool calling or with its quota used up cannot be chosen.
describe('modelMenu', () => {
  const sonnet = menuRow('anthropic/sonnet', { name: 'Sonnet', main: true });
  const haiku = menuRow('anthropic/haiku', { name: 'Haiku', main: true });
  const gemini = menuRow('google/gemini', { name: 'Gemini' });

  const disabled = menuRow('google/old', {
    name: 'Old',
    unavailableReason: 'model_disabled',
  });

  const disabledMain = menuRow('anthropic/opus', {
    name: 'Opus',
    main: true,
    unavailableReason: 'model_disabled',
  });

  const noTools = menuRow('google/gemma', {
    name: 'Gemma',
    toolCalling: false,
  });

  const spent = menuRow('anthropic/spent', {
    name: 'Spent',
    main: true,
    exhausted: true,
  });

  it.each<[string, MyModel[], string | null, ReturnType<typeof menuNames>]>([
    [
      'main models on top by name, working first; the rest below',
      [sonnet, spent, gemini, haiku, noTools],
      null,
      {
        main: [
          'anthropic/haiku',
          'anthropic/sonnet',
          'anthropic/spent (quota_exhausted)',
        ],
        others: ['google/gemini', 'google/gemma (tools_not_supported)'],
      },
    ],
    [
      'without main models every model is the list on top',
      [gemini, noTools],
      null,
      {
        main: [],
        others: ['google/gemini', 'google/gemma (tools_not_supported)'],
      },
    ],
    [
      'a disabled model is not in the menu, a disabled main one neither',
      [sonnet, disabled, disabledMain, gemini],
      'anthropic/sonnet',
      { main: ['anthropic/sonnet'], others: ['google/gemini'] },
    ],
    [
      "the conversation's disabled model stands first, even when it is not main",
      [sonnet, disabled, gemini],
      'google/old',
      {
        main: ['google/old (model_disabled)', 'anthropic/sonnet'],
        others: ['google/gemini'],
      },
    ],
  ])('%s', (_, models, current, expected) => {
    expect(menuNames(models, current)).toEqual(expected);
  });
});
