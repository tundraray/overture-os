import { describe, expect, it } from 'vitest';
import { levelAllows, nextPath } from './identity';

// AC-01.2, KD-5 of attention-push design-server.md (moved from the web hook's table): the tab and push decide alike.
// Catches: the conversation level ignored for the default; `off` letting something through; `decisions_and_failures`
// passing `answer` or silencing `failure`.
describe('levelAllows: the conversation level beats the default', () => {
  it.each([
    { threadLevel: 'all', userLevel: 'off', event: 'decision', shown: true },
    { threadLevel: 'all', userLevel: 'off', event: 'answer', shown: true },
    { threadLevel: 'all', userLevel: 'off', event: 'failure', shown: true },
    {
      threadLevel: 'decisions_and_failures',
      userLevel: 'all',
      event: 'decision',
      shown: true,
    },
    {
      threadLevel: 'decisions_and_failures',
      userLevel: 'all',
      event: 'answer',
      shown: false,
    },
    {
      threadLevel: 'decisions_and_failures',
      userLevel: 'all',
      event: 'failure',
      shown: true,
    },
    { threadLevel: 'off', userLevel: 'all', event: 'decision', shown: false },
    {
      threadLevel: null,
      userLevel: 'decisions_and_failures',
      event: 'answer',
      shown: false,
    },
    {
      threadLevel: null,
      userLevel: 'decisions_and_failures',
      event: 'failure',
      shown: true,
    },
    { threadLevel: null, userLevel: 'off', event: 'failure', shown: false },
  ] as const)(
    'thread $threadLevel, default $userLevel, $event -> $shown',
    ({ threadLevel, userLevel, event, shown }) => {
      expect(levelAllows({ threadLevel, userLevel, event })).toBe(shown);
    },
  );
});

// AC-04.5 (next): the redirect after sign-in goes to `{FRONTEND_ORIGIN}{next}`, so anything but a web
// path would be an open redirect to a foreign host.
describe('next keeps a web path with one leading slash, anything else becomes /', () => {
  it.each([
    { next: '/chat/x?y=1', expected: '/chat/x?y=1' },
    { next: '/', expected: '/' },
    { next: '//evil.example', expected: '/' },
    { next: 'https://evil.example', expected: '/' },
    { next: '', expected: '/' },
    { next: undefined, expected: '/' },
    { next: '\\evil', expected: '/' },
    { next: '/\\evil.example', expected: '/' },
    { next: '/\t/evil.example', expected: '/' },
    { next: ['/a', '/b'], expected: '/' },
  ])('$next -> $expected', ({ next, expected }) => {
    expect(nextPath(next)).toBe(expected);
  });
});
