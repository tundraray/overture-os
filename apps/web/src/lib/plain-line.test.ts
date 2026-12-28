import { describe, expect, it } from 'vitest';
import { plainLine } from '@overture-os/ui';

// conversation-outline.md, Content Rules; a palette snippet showed `**Banana**` as typed.
describe('plainLine', () => {
  it.each([
    [
      'emphasis',
      '…soft **Banana** and _ripe_ ~~pear~~',
      '…soft Banana and ripe pear',
    ],
    [
      'line marks',
      '# Fruits\n- Apple\n2. Orange\n> quoted',
      'Fruits Apple Orange quoted',
    ],
    [
      'links and images',
      'See [the list](https://x.test) ![pic](a.png)',
      'See the list pic',
    ],
    ['code', '```ts\nconst a = `b`;\n```', 'const a = b;'],
    [
      'underscores inside words',
      'run snake_case_name now',
      'run snake_case_name now',
    ],
  ])('drops %s', (_, text, expected) => {
    expect(plainLine(text)).toBe(expected);
  });
});
