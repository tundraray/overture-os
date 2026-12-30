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

/** `count` working rows of one provider, named in order. */
const rows = (count: number): ModelListRow[] =>
  Array.from({ length: count }, (_, index) =>
    row(`acme/m-${index}`, `Model ${index}`),
  );

// Cyrillic by code points: the name holds a capital ie (U+0415), the query starts with yo (U+0451).
const IE_NAME = `Mini ${String.fromCodePoint(0x415, 0x43b, 0x43a, 0x430)}`;
const YO_QUERY = String.fromCodePoint(0x451, 0x43b, 0x43a, 0x430);

const PINNED = { label: 'Default model · Haiku 4.5' };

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

// model-catalogue AC-18.4, NFR-03, model-list.md («Порядок», «Поиск»): eight rows are read by eye, from the ninth the
// list searches and groups by the provider in the id; the pinned row neither counts nor filters; the search folds case
// and yo, and matches the name or the id.
describe('modelListView', () => {
  it.each<[string, Parameters<typeof modelListView>[0], Shown]>([
    [
      'eight rows with a pinned row stay a short list',
      { rows: rows(8), pinned: PINNED, selected: null, query: '' },
      {
        mode: 'short',
        pinned: true,
        lines: Array.from({ length: 8 }, (_, index) => `Model ${index}`),
      },
    ],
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
      'a short list orders by provider and name, unavailable rows at the end',
      {
        rows: MIXED.slice(0, 4),
        pinned: null,
        selected: null,
        query: '',
      },
      {
        mode: 'short',
        pinned: false,
        lines: ['Haiku 4.5', 'Sonnet 4.5', 'GPT-5', 'Gemma 3'],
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
    [
      'the query matches part of the id, in any case, and hides the pinned row',
      { rows: MIXED, pinned: PINNED, selected: null, query: 'CLAUDE-H' },
      { mode: 'search', pinned: false, lines: ['[anthropic]', 'Haiku 4.5'] },
    ],
    [
      'yo in the query finds ie in the name',
      { rows: MIXED, pinned: null, selected: null, query: YO_QUERY },
      { mode: 'search', pinned: false, lines: ['[openai]', IE_NAME] },
    ],
    [
      'a query nothing matches leaves no groups',
      { rows: MIXED, pinned: null, selected: null, query: 'zzz' },
      { mode: 'search', pinned: false, lines: [] },
    ],
  ])('%s', (_, input, expected) => {
    expect(shown(modelListView(input))).toEqual(expected);
  });
});
