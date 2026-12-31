import { describe, expect, it } from 'vitest';

import { modelListView, type ModelListRow } from './model-list-view';

const row = (
  model: string,
  name: string,
  unavailable: string | null = null,
): ModelListRow => ({
  model,
  name,
  detail: null,
  unavailable,
});

// Cyrillic by code points: the name holds a capital ie (U+0415).
const IE_NAME = `Mini ${String.fromCodePoint(0x4_15, 0x4_3b, 0x4_3a, 0x4_30)}`;

const MIXED = [
  row('openai/gpt-5', 'GPT-5'),
  row('anthropic/claude-sonnet-4-5', 'Sonnet 4.5'),
  row('google/gemma-3', 'Gemma 3', 'no tools'),
  row('anthropic/claude-haiku-4-5', 'Haiku 4.5'),
  row('google/gemini-2.5-flash', 'Gemini 2.5 Flash'),
  row('anthropic/claude-opus-4-5', 'Opus 4.5'),
  row('kimchi/glm-5.3', 'GLM 5.3'),
  row('google/gemini-2.5-pro', 'Gemini 2.5 Pro'),
  row('openai/gpt-5-mini', IE_NAME),
];

type Shown = { mode: string; pinned: boolean; lines: string[] };

/** The view as lines: a group as `[provider]`, a row as its name. */
function shown(view: ReturnType<typeof modelListView>): Shown {
  const lines =
    view.mode === 'short'
      ? view.rows.map((line) => line.name)
      : [
          ...(view.lead === null ? [] : [view.lead.name]),
          ...view.groups.flatMap((group) => [
            `[${group.provider}]`,
            ...group.rows.map((line) => line.name),
          ]),
        ];

  return { mode: view.mode, pinned: view.pinned !== null, lines };
}

describe('modelListView', () => {
  it.each<[string, Parameters<typeof modelListView>[0], Shown]>([
    [
      'the ninth row turns on search and groups by provider, unavailable rows last in their group',
      { rows: MIXED, pinned: null, selected: null, query: '' },
      {
        mode: 'search',
        pinned: false,
        lines: [
          '[anthropic]',
          'Haiku 4.5',
          'Opus 4.5',
          'Sonnet 4.5',
          '[google]',
          'Gemini 2.5 Flash',
          'Gemini 2.5 Pro',
          'Gemma 3',
          '[kimchi]',
          'GLM 5.3',
          '[openai]',
          'GPT-5',
          IE_NAME,
        ],
      },
    ],
    [
      'the selected unavailable model stands first, outside the groups',
      {
        rows: MIXED,
        pinned: null,
        selected: 'google/gemma-3',
        query: 'gem',
      },
      {
        mode: 'search',
        pinned: false,
        lines: ['Gemma 3', '[google]', 'Gemini 2.5 Flash', 'Gemini 2.5 Pro'],
      },
    ],
  ])('%s', (_, input, expected) => {
    expect(shown(modelListView(input))).toEqual(expected);
  });
});
