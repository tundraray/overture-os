import type {
  ModelReasoningLevel,
  MyModel,
  ReasoningLevel,
} from '@overture-os/contracts';
import { describe, expect, it } from 'vitest';
import { PLAIN_MY_MODEL } from '@/test/fixtures';
import { pickerPlace, type PickerPlace } from './model-choice';
import { choiceFor, depthItems, modelMenu } from '@overture-os/client';

const row = (model: string, reasoning: boolean): MyModel => ({
  model,
  name: model,
  unavailableReason: null,
  spentUsd: 0,
  quotaUsd: null,
  remainingUsd: null,
  exhausted: false,
  ...PLAIN_MY_MODEL,
  reasoningLevels: reasoning ? ['low', 'medium', 'high'] : [],
});

const MODELS = [
  row('anthropic/claude-sonnet-4-5', true),
  row('anthropic/claude-haiku-4-5', false),
];

// turn-context KD-1, AC-02.5, model-catalogue AC-09.3: the level travels with the model when the model has it, else
// the model's recommended level; any other level is refused by the server (`reasoning_not_supported`). One rule for a
// started and a new conversation.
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
    [
      'off on a reasoning model takes its recommended level',
      'anthropic/claude-sonnet-4-5',
      'off',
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

// trainer-continue KD-4, Invariant 3, AC-09.2: the button stands only where the user writes; the skeleton only
// while that conversation's view is unread — never forever on a sub-agent's tab.
describe('pickerPlace', () => {
  const thread = { kind: 'thread' } as const;
  const agent = { kind: 'agent' } as const;
  it.each<[string, Parameters<typeof pickerPlace>[0], PickerPlace]>([
    ['the view is not read yet', { view: null }, 'skeleton'],
    ['there is no feed store', null, 'none'],
    ['the view has no chat (a sub-agent)', { view: agent }, 'none'],
    ['the view has a chat', { view: thread }, 'button'],
  ])('%s', (_, feed, expected) => {
    expect(pickerPlace(feed)).toBe(expected);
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

// model-catalogue AC-18.2, AC-18.3, AC-18.7, AC-04.1, AC-04.2 (KD-2): main models on top by name, the rest in «More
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

// model-catalogue AC-18.5, AC-09.1 (KD-2): only the model's levels, ascending; «recommended» on medium, else on the
// lowest; «costliest» on the last of two or more.
describe('depthItems', () => {
  const marks = (levels: ModelReasoningLevel[]) =>
    depthItems(levels).map(
      ({ level, recommended, costliest }) =>
        `${level}${recommended ? ' recommended' : ''}${costliest ? ' costliest' : ''}`,
    );
  it.each<[string, ModelReasoningLevel[], string[]]>([
    [
      'levels go up, medium is recommended, the last is costliest',
      ['high', 'medium', 'low'],
      ['low', 'medium recommended', 'high costliest'],
    ],
    [
      'without medium the lowest is recommended',
      ['high', 'low'],
      ['low recommended', 'high costliest'],
    ],
    ['one level is not marked costliest', ['max'], ['max recommended']],
  ])('%s', (_, levels, expected) => {
    expect(marks(levels)).toEqual(expected);
  });
});
