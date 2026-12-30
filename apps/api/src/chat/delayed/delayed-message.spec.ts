import type { SendRefusal } from '@overture-os/contracts';

import { claimSends, type ClaimSource } from './delayed-message';

// composer-context Invariant 2: a claim never sends a row that is gone, and the pass never sends a refused row —
// only «send now» does.
describe('claimSends', () => {
  it.each<{
    name: string;
    source: ClaimSource;
    held: { refusal: SendRefusal | null } | undefined;
    expected: boolean;
  }>([
    {
      name: 'the pass, a waiting row',
      source: 'pass',
      held: { refusal: null },
      expected: true,
    },
    {
      name: 'the pass, a refused row',
      source: 'pass',
      held: { refusal: 'agent_unavailable' },
      expected: false,
    },
    {
      name: 'the pass, the row is gone',
      source: 'pass',
      held: undefined,
      expected: false,
    },
    {
      name: 'send now, a waiting row',
      source: 'now',
      held: { refusal: null },
      expected: true,
    },
    {
      name: 'send now, a refused row',
      source: 'now',
      held: { refusal: 'not_accepted' },
      expected: true,
    },
    {
      name: 'send now, the row is gone',
      source: 'now',
      held: undefined,
      expected: false,
    },
  ])('$name → $expected', ({ source, held, expected }) => {
    expect(claimSends(source, held)).toBe(expected);
  });
});
