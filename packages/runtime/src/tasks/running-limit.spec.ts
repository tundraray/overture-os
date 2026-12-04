import { describe, expect, it } from 'vitest';
import { waitsForSlot } from './running-limit';

const OWNER = '00000000-0000-4000-8000-000000000001';

// turn-context AC-06.2, AC-06.3, AC-06.4, Invariant 5: the wait reason `agent_limit` the view derives.
describe('waitsForSlot', () => {
  it.each([
    ['queued, owner at the limit', 'queued', OWNER, 2, 2, true],
    ['queued, owner above the limit', 'queued', OWNER, 3, 2, true],
    ['queued, one slot free', 'queued', OWNER, 1, 2, false],
    ['queued, limit 0 means no limit', 'queued', OWNER, 5, 0, false],
    ['queued, no owner is never limited', 'queued', null, 5, 2, false],
    [
      'running itself takes a slot, it does not wait',
      'running',
      OWNER,
      2,
      2,
      false,
    ],
    ['waiting is not queued', 'waiting', OWNER, 2, 2, false],
  ] as const)('%s', (_, status, ownerId, ownerRunning, perOwner, expected) => {
    expect(waitsForSlot({ status, ownerId }, ownerRunning, perOwner)).toBe(
      expected,
    );
  });
});
