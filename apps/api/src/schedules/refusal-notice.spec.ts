import type { SendRefusal } from '@overture-os/contracts';

import { noticesRefusal } from './refusal-notice';

// A schedule refused again for the same reason must not notify every term, and a new reason must not stay silent.
describe('noticesRefusal', () => {
  it.each<{
    name: string;
    refusal: SendRefusal;
    manual?: boolean;
    previous: { refusal: SendRefusal | null } | undefined;
    ownerActive?: boolean;
    expected: boolean;
  }>([
    {
      name: 'the first trigger is refused',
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
      name: 'after a trigger without a reason, sent or with its conversation gone',
      refusal: 'agent_unavailable',
      previous: { refusal: null },
      expected: true,
    },
    {
      name: 'a manual trigger',
      refusal: 'agent_unavailable',
      manual: true,
      previous: undefined,
      expected: false,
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
    ({ refusal, manual = false, previous, ownerActive = true, expected }) => {
      expect(noticesRefusal({ refusal, manual, previous, ownerActive })).toBe(
        expected,
      );
    },
  );
});
