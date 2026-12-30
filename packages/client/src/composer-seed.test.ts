import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { ChipRecord, FileSummary } from '@overture-os/contracts';

import type { Pill } from './composer-choices';
import type { ComposerFileState } from './composer-files';
import {
  createComposerSeed,
  NEW_THREAD_TARGET,
  type ComposerFile,
  type ComposerSeed,
} from './composer-seed';

const quiet = { warn: () => {} };

/** The page's storage; Node has none. */
const saved = new Map<string, string>();
const storage = {
  getItem: (key: string) => saved.get(key) ?? null,
  setItem: (key: string, value: string) => void saved.set(key, value),
  removeItem: (key: string) => void saved.delete(key),
};
beforeEach(() => {
  saved.clear();
  vi.stubGlobal('window', { localStorage: storage });
});

/** A store of a page signed in as `userId`; null — the user is not read yet. */
const seedAs = (userId: string | null): ComposerSeed =>
  createComposerSeed({
    currentUser: {
      getState: () => ({ user: userId === null ? null : { id: userId } }),
    },
    logger: quiet,
  });

const LOGS: ChipRecord = {
  id: '7f3c1a52-4b8e-4c1d-9a0e-2d6b5f8e1c40',
  kind: 'agent',
  name: 'Log review',
};
const REVIEW: ChipRecord = {
  id: '2a9d6e14-8c3b-4f70-b5d1-6e0c9a4f7b23',
  kind: 'agent',
  name: 'Review',
};
const RESEARCH: ChipRecord = {
  id: '0b9a4b8e-6c1e-4f43-9a52-3f0d1c2e5a71',
  kind: 'deep_agent',
  name: 'Research',
};

const OUTAGE: Pill = {
  ref: { kind: 'conversation', id: '9c1e7b40-2f5a-4d8e-a3b6-1e0f4c7d2a95' },
  title: 'Payment outage',
};
const REPORT: Pill = {
  ref: { kind: 'task', id: '4e8b2d71-6a0c-4f39-b5e2-7d1c9a3f0b68' },
  title: 'Q4 report',
};

/** The titles of the target's pills. */
const pillTitles = (seed: ComposerSeed, target: string): string[] =>
  (seed.getState().pills.get(target) ?? []).map((pill) => pill.title);

type Chips = Record<string, string[]>;

/** Each row drives a fresh store; `expected` is the chip names of every target that has any afterwards. */
const cases: [
  title: string,
  run: (seed: ComposerSeed) => void,
  expected: Chips,
][] = [
  [
    'records of one conversation join in order, each once, and leave another alone',
    (seed) => {
      seed.put('t2', { record: RESEARCH });
      seed.put('t1', { record: LOGS });
      seed.put('t1', { record: REVIEW });
      seed.put('t1', { record: { ...LOGS } });
    },
    { t1: ['Log review', 'Review'], t2: ['Research'] },
  ],
  [
    'the action chip replaces the records, and a record replaces it',
    (seed) => {
      seed.put('t1', { record: LOGS });
      seed.put('t1', { record: REVIEW });
      seed.put('t1', { action: 'test_run' });
      seed.put('t2', { action: 'test_run' });
      seed.put('t2', { record: LOGS });
    },
    { t1: ['test_run'], t2: ['Log review'] },
  ],
  [
    'the text is taken once and the chip stays',
    (seed) => {
      seed.put('t1', { record: LOGS, text: 'Find the errors' });
      expect(seed.takeText('t1')).toBe('Find the errors');
      expect(seed.takeText('t1')).toBeNull();
    },
    { t1: ['Log review'] },
  ],
  [
    '«✕» drops its chip only',
    (seed) => {
      seed.put('t1', { record: LOGS });
      seed.put('t1', { record: REVIEW });
      seed.put('t2', { record: LOGS });
      seed.removeChip('t1', LOGS);
    },
    { t1: ['Review'], t2: ['Log review'] },
  ],
  [
    'the conversation is gone: its chip and text move to a new conversation',
    (seed) => {
      seed.put('t1', { record: LOGS, text: 'Find the errors' });
      seed.move('t1', NEW_THREAD_TARGET);
      expect(seed.takeText('t1')).toBeNull();
      expect(seed.takeText(NEW_THREAD_TARGET)).toBe('Find the errors');
    },
    { [NEW_THREAD_TARGET]: ['Log review'] },
  ],
  // turn-context Invariant 2: the first message of a new conversation keeps its plan mode on the created one.
  [
    'plan mode moves with the chip to the created conversation and an accepted send turns it off there only',
    (seed) => {
      seed.put(NEW_THREAD_TARGET, { record: LOGS });
      seed.setPlan(NEW_THREAD_TARGET, true);
      seed.setPlan('t2', true);
      seed.move(NEW_THREAD_TARGET, 't1');
      expect([...seed.getState().plans].sort()).toEqual(['t1', 't2']);
      seed.setPlan('t1', false);
      expect([...seed.getState().plans]).toEqual(['t2']);
    },
    { t1: ['Log review'] },
  ],
  // composer-context DC-4, Invariant 4: the first message of a new conversation carries its pills to the created one.
  [
    'the pills move with the chip to the created conversation, a thing mentioned on both standing once',
    (seed) => {
      seed.put(NEW_THREAD_TARGET, { record: LOGS });
      seed.addPills(NEW_THREAD_TARGET, [OUTAGE, REPORT]);
      seed.addPills('t1', [REPORT]);
      seed.move(NEW_THREAD_TARGET, 't1');
      expect(pillTitles(seed, NEW_THREAD_TARGET)).toEqual([]);
      expect(pillTitles(seed, 't1')).toEqual(['Q4 report', 'Payment outage']);
    },
    { t1: ['Log review'] },
  ],
];

// Invariant 4, KD-5: the text is taken once, the chip waits for send or «✕».
describe('composerSeed', () => {
  it.each(cases)('%s', (_title, run, expected) => {
    const seed = seedAs(null);

    run(seed);

    const chips = Object.fromEntries(
      [...seed.getState().chips].map(([target, put]) => [
        target,
        put.map((chip) => ('name' in chip ? chip.name : chip.action)),
      ]),
    );
    expect(chips).toEqual(expected);
  });
});

const summaryOf = (name: string): FileSummary => ({
  id: '5d2f8a61-3c4e-4b7a-9e1d-8f0a6c2b4e37',
  name,
  mediaType: 'text/plain',
  kind: 'text',
  size: 12,
});

const tileOf = (name: string, state: ComposerFileState): ComposerFile => ({
  key: name,
  file: new File([], name),
  upload: new AbortController(),
  outcome: new Promise(() => {}),
  ...state,
});

/** What the field of `t1` opens with on a new page: its text, quote, chips and tiles. */
const openField = (seed: ComposerSeed) => {
  const text = seed.open('t1') ?? seed.takeText('t1') ?? '';
  const { chips, files, quotes } = seed.getState();
  return {
    text,
    quote: quotes.get('t1')?.text ?? null,
    chips: (chips.get('t1') ?? []).map((chip) =>
      'name' in chip ? chip.name : chip.action,
    ),
    pills: pillTitles(seed, 't1'),
    files: (files.get('t1') ?? []).map((tile) => tile.file.name),
  };
};

type Field = ReturnType<typeof openField>;

const EMPTY_FIELD: Field = {
  text: '',
  quote: null,
  chips: [],
  pills: [],
  files: [],
};

// composer-context KD-1, NFR-03, DC-11, DC-12, Invariants 1, 2: the field is saved whole under the user and the
// target and comes back on a new page; another user, an unknown one and a broken value read an empty field.
describe('composerSeed saves the field', () => {
  it.each<[string, () => ComposerSeed, Field, number]>([
    [
      'the text, chips and uploaded tile come back to the same user',
      () => {
        const before = seedAs('u-a');
        before.open('t1');
        before.type('t1', 'Find the errors');
        before.put('t1', { record: LOGS });
        before.put('t1', { record: REVIEW });
        before.addFiles('t1', [
          tileOf('notes.txt', {
            status: 'uploaded',
            summary: summaryOf('notes.txt'),
          }),
        ]);
        return seedAs('u-a');
      },
      {
        text: 'Find the errors',
        quote: null,
        chips: ['Log review', 'Review'],
        pills: [],
        files: ['notes.txt'],
      },
      1,
    ],
    // AC-10.1: a pill comes back with its title.
    [
      'a pill comes back with its title',
      () => {
        const before = seedAs('u-a');
        before.open('t1');
        before.addPills('t1', [OUTAGE]);
        return seedAs('u-a');
      },
      { ...EMPTY_FIELD, pills: ['Payment outage'] },
      1,
    ],
    // chat-library AC-11.6: the quote over the field comes back with the draft, and alone it keeps the key.
    [
      'the quote comes back, alone too',
      () => {
        const before = seedAs('u-a');
        before.open('t1');
        before.quote('t1', { text: 'upstream stopped', messageId: 'm1' });
        return seedAs('u-a');
      },
      { ...EMPTY_FIELD, quote: 'upstream stopped' },
      1,
    ],
    [
      'another user in the same browser reads an empty field',
      () => {
        const before = seedAs('u-a');
        before.open('t1');
        before.type('t1', 'Find the errors');
        return seedAs('u-b');
      },
      EMPTY_FIELD,
      1,
    ],
    [
      'nothing is written while the user is unknown',
      () => {
        const before = seedAs(null);
        before.open('t1');
        before.type('t1', 'Find the errors');
        return seedAs('u-a');
      },
      EMPTY_FIELD,
      0,
    ],
    [
      'nothing is read while the user is unknown',
      () => {
        const before = seedAs('u-a');
        before.open('t1');
        before.type('t1', 'Find the errors');
        return seedAs(null);
      },
      EMPTY_FIELD,
      1,
    ],
    [
      'a value that does not parse reads as an empty field',
      () => {
        storage.setItem('aos_composer:u-a:t1', '{"text":');
        return seedAs('u-a');
      },
      EMPTY_FIELD,
      0,
    ],
    [
      'an emptied field removes its key',
      () => {
        const before = seedAs('u-a');
        before.open('t1');
        before.type('t1', 'Find the errors');
        before.type('t1', '');
        return seedAs('u-a');
      },
      EMPTY_FIELD,
      0,
    ],
    [
      'a tile still uploading or failed is not saved',
      () => {
        const before = seedAs('u-a');
        before.open('t1');
        before.addFiles('t1', [
          tileOf('draft.txt', { status: 'uploading', progress: 40 }),
          tileOf('broken.txt', { status: 'failed', error: new Error('500') }),
          tileOf('notes.txt', {
            status: 'uploaded',
            summary: summaryOf('notes.txt'),
          }),
        ]);
        return seedAs('u-a');
      },
      { ...EMPTY_FIELD, files: ['notes.txt'] },
      1,
    ],
    [
      'a waiting template text replaces the saved text and a chip in memory stays',
      () => {
        const before = seedAs('u-a');
        before.open('t1');
        before.type('t1', 'Find the errors');
        before.put('t1', { record: LOGS });
        const after = seedAs('u-a');
        after.put('t1', { record: REVIEW, text: 'Use the template' });
        return after;
      },
      { ...EMPTY_FIELD, text: 'Use the template', chips: ['Review'] },
      1,
    ],
  ])('%s', (_title, arrange, expected, keys) => {
    const after = arrange();

    expect(openField(after)).toEqual(expected);
    expect(saved.size).toBe(keys);
  });
});

// Catches: a new chat's draft lost when a first message that did not go comes back to the new chat.
it('the text of a removed conversation goes before the draft of the new chat', () => {
  const seed = seedAs('u-a');
  seed.open(NEW_THREAD_TARGET);
  seed.type(NEW_THREAD_TARGET, 'And a budget');
  seed.open('t1');
  seed.type('t1', 'Make a plan');

  seed.move('t1', NEW_THREAD_TARGET);

  expect(seedAs('u-a').open(NEW_THREAD_TARGET)).toBe(
    'Make a plan\nAnd a budget',
  );
});

// A message put after the draft must not lose what is typed or attached, nor a message already waiting.
describe('composerSeed appends to the field', () => {
  it('two texts wait in order apart from the draft, which stays whole', () => {
    const seed = seedAs('u-a');
    seed.open('t1');
    seed.type('t1', 'Add a filter');
    seed.put('t1', { record: LOGS });
    seed.addPills('t1', [OUTAGE]);
    seed.quote('t1', { text: 'upstream stopped', messageId: 'm1' });
    const draft = openField(seed);

    seed.append('t1', 'Fix the first');
    seed.append('t1', 'Fix the second');

    expect(openField(seed)).toEqual(draft);
    expect(seed.takeAppended('t1')).toBe('Fix the first\n\nFix the second');
    expect(seed.takeAppended('t1')).toBeNull();
  });

  it('the waiting text moves to the created conversation, after what waits there', () => {
    const seed = seedAs('u-a');
    seed.append(NEW_THREAD_TARGET, 'Fix the second');
    seed.append('t1', 'Fix the first');

    seed.move(NEW_THREAD_TARGET, 't1');

    expect(seed.takeAppended(NEW_THREAD_TARGET)).toBeNull();
    expect(seed.takeAppended('t1')).toBe('Fix the first\n\nFix the second');
  });
});
