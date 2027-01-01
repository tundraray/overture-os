import { describe, expect, it } from 'vitest';

import { linkPolicy, type LinkPolicy } from './markdown-policy';

describe('linkPolicy', () => {
  it.each<[string | undefined, LinkPolicy]>([
    ['javascript:alert(1)', { kind: 'unsafe' }],
    [' JAVASCRIPT:alert(1)', { kind: 'unsafe' }],
    ['data:text/html,<script>alert(1)</script>', { kind: 'unsafe' }],
    ['https://example.com', { kind: 'new-tab', href: 'https://example.com' }],
    ['/chat/x', { kind: 'new-tab', href: '/chat/x' }],
    ['#user-content-fn-1', { kind: 'fragment', href: '#user-content-fn-1' }],
  ])('maps %j to %j', (url, expected) => {
    expect(linkPolicy(url)).toEqual(expected);
  });
});
