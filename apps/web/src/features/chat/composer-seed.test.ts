import type { ChipRecord } from '@overture-os/contracts';
import { describe, expect, it } from 'vitest';
import {
  createComposerSeed,
  NEW_THREAD_TARGET,
  type ComposerSeed,
} from './composer-seed';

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

type Chips = Record<string, string>;

/** Each row drives a fresh store; `expected` is the chip name of every target that has one afterwards. */
const cases: Array<
  [title: string, run: (seed: ComposerSeed) => void, expected: Chips]
> = [
  [
    'a new chip replaces the previous one of the same conversation and leaves another alone',
    (seed) => {
      seed.put('t2', { record: RESEARCH });
      seed.put('t1', { record: LOGS });
      seed.put('t1', { record: REVIEW });
    },
    { t1: 'Review', t2: 'Research' },
  ],
  [
    'the text is taken once and the chip stays',
    (seed) => {
      seed.put('t1', { record: LOGS, text: 'Find the errors' });
      expect(seed.takeText('t1')).toBe('Find the errors');
      expect(seed.takeText('t1')).toBeNull();
    },
    { t1: 'Log review' },
  ],
  [
    '«✕» or an accepted send drops the chip of that conversation only',
    (seed) => {
      seed.put('t1', { record: LOGS });
      seed.put('t2', { record: REVIEW });
      seed.clear('t1');
    },
    { t2: 'Review' },
  ],
  [
    'the conversation is gone: its chip and text move to a new conversation',
    (seed) => {
      seed.put('t1', { record: LOGS, text: 'Find the errors' });
      seed.move('t1', NEW_THREAD_TARGET);
      expect(seed.takeText('t1')).toBeNull();
      expect(seed.takeText(NEW_THREAD_TARGET)).toBe('Find the errors');
    },
    { [NEW_THREAD_TARGET]: 'Log review' },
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
    { t1: 'Log review' },
  ],
];

// Invariant 4 (one chip per composer), KD-5: the text is taken once, the chip waits for send or «✕».
describe('composerSeed', () => {
  it.each(cases)('%s', (_title, run, expected) => {
    const seed = createComposerSeed();

    run(seed);

    const chips = Object.fromEntries(
      [...seed.getState().chips].map(([target, chip]) => [
        target,
        'name' in chip ? chip.name : chip.action,
      ]),
    );
    expect(chips).toEqual(expected);
  });
});
