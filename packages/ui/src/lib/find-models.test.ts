import { describe, expect, it } from 'vitest';

import { modelMenu } from '@overture-os/client';
import type { MyModel } from '@overture-os/contracts';
import { PLAIN_MY_MODEL } from '@overture-os/contracts/testing';

import { findModels } from './find-models';

const model = (id: string, fields: Partial<MyModel> = {}): MyModel => ({
  ...PLAIN_MY_MODEL,
  unavailableReason: null,
  spentUsd: 0,
  quotaUsd: null,
  remainingUsd: null,
  exhausted: false,
  model: id,
  name: id,
  ...fields,
});

const MENU = modelMenu(
  [
    model('anthropic/sonnet', { main: true }),
    model('anthropic/haiku', { main: true }),
    model('google/gemini'),
    model('google/old', { unavailableReason: 'model_disabled' }),
  ],
  'google/old',
);

describe('findModels', () => {
  it.each<[string, Record<string, string[]>]>([
    ['SONN', { Anthropic: ['anthropic/sonnet'] }],
    ['google', { Google: ['google/gemini', 'google/old'] }],
    ['nothing like this', {}],
  ])(
    '«%s» is looked for among every model, the main and the broken one too',
    (query, expected) => {
      const found = findModels(MENU, query).map(({ title, models }) => [
        title,
        models.map((row) => row.model.model),
      ]);

      expect(Object.fromEntries(found)).toEqual(expected);
    },
  );
});
