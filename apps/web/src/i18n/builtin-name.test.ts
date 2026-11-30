import { BUILTIN_ROLE_KEY, CHAT_BUILTIN_KEY } from '@overture-os/contracts';
import { describe, expect, it } from 'vitest';
import { builtinName, builtinRoleName } from './builtin-name';
import { catalogOf } from './catalog';

// The seeded names are English; a Russian page shows the `ru` catalogue's names.
const RU_NAMES = catalogOf('ru').common.builtinNames;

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
    [
      'the built-in role',
      { builtinKey: BUILTIN_ROLE_KEY, name: 'Super administrator' },
      RU_NAMES.super_admin,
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

describe('builtinRoleName', () => {
  // access-levels AC-38.2: both built-in roles are named in the page's language by their name alone.
  it.each([
    [
      'the super administrator role',
      'Super administrator',
      RU_NAMES.super_admin,
    ],
    ['the everyone role', 'All employees', RU_NAMES.everyone],
    ['a role an administrator named', 'SRE', 'SRE'],
  ])('%s', (_, name, expected) => {
    expect(builtinRoleName(name, 'ru')).toBe(expected);
  });
});
