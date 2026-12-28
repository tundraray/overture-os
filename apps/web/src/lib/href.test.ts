import { describe, expect, it } from 'vitest';
import { webPageHref } from '@overture-os/client';

// chat-elements NFR-01, source-link.md part 3: the card's address is the host and path the link opens, so credentials
// or padding in the raw text cannot make it name another site.
describe('webPageHref', () => {
  it.each([
    [
      'a plain page',
      'https://wiki.test/runbook?x=1#top',
      {
        href: 'https://wiki.test/runbook?x=1#top',
        address: 'wiki.test/runbook',
      },
    ],
    [
      'credentials that look like a host',
      'https://bank.test@evil.test/login',
      { href: 'https://bank.test@evil.test/login', address: 'evil.test/login' },
    ],
    [
      'padding around the address',
      '  http://wiki.test:8080/a b  ',
      { href: 'http://wiki.test:8080/a%20b', address: 'wiki.test:8080/a%20b' },
    ],
    ['a script address', 'javascript:alert(1)', null],
  ])('%s', (_, url, expected) => {
    expect(webPageHref(url)).toEqual(expected);
  });
});
