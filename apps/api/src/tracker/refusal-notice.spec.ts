import type { SendRefusal } from '@overture-os/contracts';

import { noticesRefusal } from './refusal-notice';

// A task refused again for the same reason must not notify every term, and a new reason must not stay silent.
describe('noticesRefusal', () => {
  it.each<{
    name: string;
    refusal: SendRefusal;
    previous: { refusal: SendRefusal | null } | undefined;
    ownerActive?: boolean;
    expected: boolean;
  }>([
    {
      name: 'the first run is refused',
      refusal: 'agent_unavailable',
      previous: undefined,
      expected: true,
    },
    {
      name: 'the same reason again',
      refusal: 'agent_unavailable',
      previous: { refusal: 'agent_unavailable' },
      expected: false,
    },
    {
      name: 'another reason',
      refusal: 'model_unavailable',
      previous: { refusal: 'agent_unavailable' },
      expected: true,
    },
    {
      name: 'after a sent run',
      refusal: 'agent_unavailable',
      previous: { refusal: null },
      expected: true,
    },
    {
      name: 'the owner is disabled',
      refusal: 'not_accepted',
      previous: undefined,
      ownerActive: false,
      expected: false,
    },
  ])(
    '$name → $expected',
    ({ refusal, previous, ownerActive = true, expected }) => {
      expect(noticesRefusal({ refusal, previous, ownerActive })).toBe(expected);
    },
  );
});
