import type { SettingsRepository } from '@overture-os/db';

import { cutText } from '../../shared/text';

import {
  fullChars,
  linesOf,
  readPage,
  resultForModel,
  searchOf,
} from './large-result';

// R-1…R-3 of the tool-result-reading plan; risk «a page splits a character or a very long line».
// Expected values are literals counted by hand.

/** A one-line JSON answer of 4 500 characters, as MCP servers send them. */
const ONE_LINE_JSON = `{${'x'.repeat(4498)}}`;
/** 'a' ×1999, then an emoji (a surrogate pair) across the 2 000-character line cap. */
const PAIR_ON_LINE_CAP = `${'a'.repeat(1999)}😀b`;
const FOUR_LINES = 'a\nb\nc\nd\n';
/** A line of 2 000 bytes, a quarter of a page of 2 000 tokens. */
const QUARTER = `${'a'.repeat(1999)}\n`;

/** Settings whose page holds 2 000 tokens of 4 bytes each, the smallest there is. */
const SMALL_PAGES = {
  read: async () => ({
    value: { storeFromChars: 50_000, previewChars: 2000, readMaxTokens: 2000 },
  }),
} as unknown as Pick<SettingsRepository, 'read'>;

/** The wrapper of `text` under `call-7` with a preview of `previewChars`. */
const wrapperOf = (text: string, previewChars: number): string =>
  resultForModel(
    'call-7',
    { value: text, text },
    { storeFromChars: 0, previewChars },
  ).text;

describe('a stored result is replaced by the wrapper and read in exact parts', () => {
  it.each([
    [
      'both cuts move to the line breaks near them',
      'line one\nline two\nline three\nline four\nline five',
      24,
      [
        'Preview (first 8 and last 9 characters):',
        'line one',
        '[31 characters left out]',
        'line five',
      ],
    ],
    [
      'line breaks far from the cuts keep the whole halves',
      'ab\ncdefghijkl_____________mnopqrstuvw\nxy',
      20,
      [
        'Preview (first 10 and last 10 characters):',
        'ab\ncdefghi',
        '[20 characters left out]',
        'qrstuvw\nxy',
      ],
    ],
    [
      'neither cut splits a surrogate pair',
      'abcd😀efghij😀klmn',
      10,
      [
        'Preview (first 4 and last 4 characters):',
        'abcd',
        '[10 characters left out]',
        'klmn',
      ],
    ],
  ])('preview: %s', (_case, text, previewChars, expected) => {
    expect(wrapperOf(text, previewChars)).toContain(
      `\n${[...expected, '[end of preview]'].join('\n')}\n`,
    );
  });

  it('a stored result is replaced by the wrapper with its size, callId, preview and how to read it', () => {
    expect(wrapperOf('first line\nsecond line\nthird line', 24)).toBe(
      [
        '[stored result] Output too large: 33 characters. The full output is stored under callId "call-7".',
        'Preview (first 10 and last 10 characters):',
        'first line',
        '[13 characters left out]',
        'third line',
        '[end of preview]',
        'Read the rest with read_tool_result (callId "call-7", offset = first line, from 1) or search it with search_tool_result (callId, pattern); if you have run_code, a script reads it with readResult("call-7").',
        'For a summary or an analysis, read the whole content in sequential parts; if you did not, say which part you read.',
      ].join('\n'),
    );
  });

  // Catches: the profile's result size read as the wrapper's length instead of the stored result's.
  it.each([
    [
      'a wrapper names the stored length',
      wrapperOf('first line\nsecond line\nthird line', 24),
      33,
    ],
    ['a plain result is its own length', 'abcde', 5],
  ])('full length: %s', (_case, text, expected) => {
    expect(fullChars(text)).toBe(expected);
  });

  it.each([
    ['a one-line JSON of 4 500 characters', ONE_LINE_JSON, [2000, 2000, 500]],
    [
      'a surrogate pair on the line cap stays in the next line',
      PAIR_ON_LINE_CAP,
      [1999, 3],
    ],
    [
      'a line ends after its line break, an empty line included',
      'a\n\nb',
      [2, 1, 1],
    ],
    ['an empty text has no lines', '', []],
  ] as const)('lines: %s', (_case, text, lengths) => {
    const lines = linesOf(text);
    expect(lines.map((line) => line.length)).toEqual(lengths);
    expect(lines.join('')).toBe(text);
  });

  it.each([
    [
      'the first page names the next offset',
      FOUR_LINES,
      { offset: 1, limit: 2 },
      {
        kind: 'page',
        text: '[partial view: lines 1-2 of 4; next page at offset 3. Do not answer from this page alone.]\na\nb\n',
        lastLine: 2,
        totalLines: 4,
      },
    ],
    [
      'the last page says the text ends',
      FOUR_LINES,
      { offset: 3 },
      {
        kind: 'page',
        text: '[lines 3-4 of 4: end of the text.]\nc\nd\n',
        lastLine: 4,
        totalLines: 4,
      },
    ],
    [
      'the token limit shortens the page',
      `${QUARTER.repeat(4)}b\n`,
      { offset: 1 },
      {
        kind: 'page',
        text: `[partial view: lines 1-4 of 5; next page at offset 5. Do not answer from this page alone.]\n${QUARTER.repeat(4)}`,
        lastLine: 4,
        totalLines: 5,
      },
    ],
    [
      'an offset past the last line',
      FOUR_LINES,
      { offset: 5 },
      { kind: 'past_end', total: 4 },
    ],
  ] as const)('page: %s', async (_case, text, request, expected) => {
    expect(await readPage(SMALL_PAGES, text, request)).toEqual(expected);
  });

  it('consecutive pages from the banner offsets join into exactly the stored text', async () => {
    const part = `head\n${ONE_LINE_JSON}\n${PAIR_ON_LINE_CAP}\nжжж\ntail`;
    const text = part.repeat(3);
    let joined = '';
    let offset = 1;
    let pages = 0;

    for (;;) {
      const page = await readPage(SMALL_PAGES, text, { offset });
      if (page.kind !== 'page') {
        throw new Error(`offset ${offset} is past the end`);
      }

      pages += 1;
      joined += page.text.slice(page.text.indexOf('\n') + 1);
      if (page.lastLine === page.totalLines) break;

      offset = page.lastLine + 1;
    }

    expect(pages).toBeGreaterThan(1);
    expect(joined).toBe(text);
  });

  const LOG = 'Billing ok\nauth failed\nBILLING failed\nbilling retry\n';

  it.each([
    [
      'case-insensitive matches with their line numbers',
      'billing',
      100,
      {
        kind: 'found',
        text: '[3 of 3 matching lines]\n1: Billing ok\n3: BILLING failed\n4: billing retry',
        total: 3,
        shown: 3,
      },
    ],
    [
      // 8 tokens = 32 bytes: «1: Billing ok» and «3: BILLING failed» with their line breaks are 32
      'the token limit cuts the matches and asks to refine the pattern',
      'billing',
      8,
      {
        kind: 'found',
        text: '[2 of 3 matching lines; refine the pattern to see the rest]\n1: Billing ok\n3: BILLING failed',
        total: 3,
        shown: 2,
      },
    ],
    ['no matching line', 'missing', 100, { kind: 'none' }],
  ] as const)('search: %s', (_case, pattern, maxTokens, expected) => {
    expect(searchOf(LOG, pattern, { maxTokens })).toEqual(expected);
  });

  it('search shows at most 100 matching lines', () => {
    const found = searchOf('x\n'.repeat(150), 'X', { maxTokens: 100_000 });

    expect(found.kind === 'found' && found.text.split('\n')[0]).toBe(
      '[100 of 150 matching lines; refine the pattern to see the rest]',
    );

    expect(found).toMatchObject({ total: 150, shown: 100 });
  });

  it.each([
    [
      'a text over the limit is cut with the number of cut characters',
      'abcdefghij',
      4,
      'abcd\nresult cut by 6 characters',
    ],
    [
      'the cut never splits a surrogate pair',
      'abc😀de',
      4,
      'abc\nresult cut by 4 characters',
    ],
    ['a text within the limit stays whole', 'abcd', 4, 'abcd'],
  ])('error cut: %s', (_case, text, maxChars, expected) => {
    expect(cutText(text, maxChars)).toBe(expected);
  });
});
