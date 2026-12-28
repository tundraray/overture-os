import {
  CHAT_BUILTIN_KEY,
  trainerRunDescription,
} from '@overture-os/contracts';
import { describe, expect, it } from 'vitest';
import {
  agentDescription,
  builtinName,
  builtinRoleName,
} from '@overture-os/ui';
import { catalogOf } from './catalog';

// The seeded names are English; a Russian page shows the `ru` catalogue's names.
const RU_NAMES = catalogOf('ru').common.builtinNames;
const RU_RUNS = catalogOf('ru').common.trainerRuns;

describe('builtinName', () => {
  // AC-06.1, AC-06.2, AC-06.4: translates a seeded built-in name and keeps an admin-given one.
  it.each([
    [
      'a seeded built-in record',
      { builtinKey: CHAT_BUILTIN_KEY, name: 'Main chat' },
      RU_NAMES.chat,
    ],
    [
      'a renamed built-in record',
      { builtinKey: CHAT_BUILTIN_KEY, name: 'Support chat' },
      'Support chat',
    ],
    // plugins KD-4: a plugin's record reaches its recipient as `plugin:name` and shows without the prefix.
    [
      "a plugin's record for its recipient",
      {
        builtinKey: null,
        name: 'db-tools:Code review',
        plugin: { name: 'db-tools' },
      },
      'Code review',
    ],
    [
      "a plugin's record already named without the prefix (its lead)",
      { builtinKey: null, name: 'Code review', plugin: { name: 'db-tools' } },
      'Code review',
    ],
  ])('%s', (_, named, expected) => {
    expect(builtinName(named, 'ru')).toBe(expected);
  });
});

describe('agentDescription', () => {
  // Catches: a trainer's run left in English on a Russian page, its numbers swapped, another run's text translated.
  it.each([
    [
      'the judge of a pair',
      trainerRunDescription({ kind: 'pairJudge', pair: 2, attempt: 5 }),
      'Judge of pair 2 of attempt 5',
      RU_RUNS.pairJudge.replace('{pair}', '2').replace('{attempt}', '5'),
    ],
    [
      'a test',
      trainerRunDescription({ kind: 'test', test: 3 }),
      'Test 3',
      RU_RUNS.test.replace('{test}', '3'),
    ],
    [
      'the judge of a test',
      trainerRunDescription({ kind: 'testJudge', test: 4 }),
      'Judge of test 4',
      RU_RUNS.testJudge.replace('{test}', '4'),
    ],
    [
      'a description that only starts like a test',
      'Test 3 imports',
      'Test 3 imports',
      'Test 3 imports',
    ],
    [
      'a whole task in place of a name',
      `Compare the payment errors of both nights\n\n${'and list every cause '.repeat(20)}`,
      'Compare the payment errors of both nights and list every cause and list every…',
      'Compare the payment errors of both nights and list every cause and list every…',
    ],
  ])('%s', (_, description, en, ru) => {
    const agent = { description, origin: null };
    expect(agentDescription(agent, 'en')).toBe(en);
    expect(agentDescription(agent, 'ru')).toBe(ru);
  });
});

describe('builtinRoleName', () => {
  // access-levels AC-38.2: both built-in roles are named in the page's language by their name alone.
  it.each([
    [
      'the super administrator role',
      'Super administrator',
      RU_NAMES.super_admin,
    ],
    ['the everyone role', 'All users', RU_NAMES.everyone],
  ])('%s', (_, name, expected) => {
    expect(builtinRoleName(name, 'ru')).toBe(expected);
  });
});
