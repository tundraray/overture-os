import { describe, expect, it } from 'vitest';

import type { MyModel, ReasoningLevel } from '@overture-os/contracts';

import {
  choiceFor,
  modelMenu,
  type MenuModel,
  type MenuProvider,
} from './model-choice';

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

/** An unavailable model as `id (reason)`. */
const label = ({ model, reason }: MenuModel): string =>
  reason === null ? model.model : `${model.model} (${reason})`;

const byTitle = (providers: MenuProvider[]): Record<string, string[]> =>
  Object.fromEntries(
    providers.map(({ title, models }) => [title, models.map(label)]),
  );

function menuNames(models: MyModel[], current: string | null) {
  const { broken, recommended, providers } = modelMenu(models, current);
  return {
    broken: broken && label(broken),
    recommended: recommended.map(label),
    providers: byTitle(providers),
  };
}

// The main models on top, then every model by provider, working first and by name; a disabled model is gone unless it is
// the conversation's own, which stands first; a model without tool calling or with its quota used up cannot be chosen.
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
      'main models on top, working first; every model by provider',
      [sonnet, spent, gemini, haiku, noTools],
      null,
      {
        broken: null,
        recommended: [
          'anthropic/haiku',
          'anthropic/sonnet',
          'anthropic/spent (quota_exhausted)',
        ],
        providers: {
          Anthropic: [
            'anthropic/haiku',
            'anthropic/sonnet',
            'anthropic/spent (quota_exhausted)',
          ],
          Google: ['google/gemini', 'google/gemma (tools_not_supported)'],
        },
      },
    ],
    [
      'only main models: no providers under them',
      [sonnet, haiku, disabled],
      null,
      {
        broken: null,
        recommended: ['anthropic/haiku', 'anthropic/sonnet'],
        providers: {},
      },
    ],
    [
      "the conversation's disabled model stands first and nowhere else",
      [sonnet, disabled, disabledMain, gemini],
      'google/old',
      {
        broken: 'google/old (model_disabled)',
        recommended: ['anthropic/sonnet'],
        providers: {
          Anthropic: ['anthropic/sonnet'],
          Google: ['google/gemini'],
        },
      },
    ],
  ])('%s', (_, models, current, expected) => {
    expect(menuNames(models, current)).toEqual(expected);
  });
});
