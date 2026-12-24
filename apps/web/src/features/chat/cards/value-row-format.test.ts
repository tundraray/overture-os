import { describe, expect, it } from 'vitest';

import { valueRows } from './value-row-format';

describe('valueRows value formatting', () => {
  it.each([
    {
      name: 'true reads the catalogue’s «yes»',
      value: true,
      shown: { kind: 'message', key: 'values.yes' },
    },
    {
      name: 'false reads the catalogue’s «no»',
      value: false,
      shown: { kind: 'message', key: 'values.no' },
    },
    {
      name: 'null reads as a dash',
      value: null,
      shown: { kind: 'text', text: '—' },
    },
    {
      name: 'an empty string reads as a dash',
      value: '',
      shown: { kind: 'text', text: '—' },
    },
    {
      name: 'a nested object is compact JSON',
      value: { id: 1, tags: ['a'] },
      shown: { kind: 'json', text: '{"id":1,"tags":["a"]}' },
    },
  ])('$name', ({ value, shown }) => {
    expect(valueRows({ key: value })?.[0]?.value).toEqual(shown);
  });

  it('an argument named as a member of every object is labelled by its name', () => {
    expect(valueRows({ constructor: 'x' })?.[0]?.label).toBe('constructor');
  });
});
