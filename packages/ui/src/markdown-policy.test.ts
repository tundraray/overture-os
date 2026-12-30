import { describe, expect, it } from 'vitest';

import { linkPolicy, type LinkPolicy } from './markdown-policy';

describe('linkPolicy', () => {
  it.each<[string | undefined, LinkPolicy]>([
    ['javascript:alert(1)', { kind: 'unsafe' }],
    [' JAVASCRIPT:alert(1)', { kind: 'unsafe' }],
    ['data:text/html,<script>alert(1)</script>', { kind: 'unsafe' }],
    ['vbscript:msgbox(1)', { kind: 'unsafe' }],
    ['', { kind: 'unsafe' }],
    [undefined, { kind: 'unsafe' }],
    ['https://example.com', { kind: 'new-tab', href: 'https://example.com' }],
    [
      'http://example.com/page',
      { kind: 'new-tab', href: 'http://example.com/page' },
    ],
    ['/chat/x', { kind: 'new-tab', href: '/chat/x' }],
    ['./a', { kind: 'new-tab', href: './a' }],
    ['?q', { kind: 'new-tab', href: '?q' }],
    ['#user-content-fn-1', { kind: 'fragment', href: '#user-content-fn-1' }],
    ['mailto:a@b.c', { kind: 'mail', href: 'mailto:a@b.c' }],
  ])('maps %j to %j', (url, expected) => {
    expect(linkPolicy(url)).toEqual(expected);
  });
});
