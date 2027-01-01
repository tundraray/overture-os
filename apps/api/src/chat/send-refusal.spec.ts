import { AgentsError } from '@overture-os/agents';
import type { SendRefusal } from '@overture-os/contracts';

import { httpError } from '../common/api-error';

import { refusalOf } from './send-refusal';

// The user acts on the reason, so an agent out of reach, a refused model and a closed conversation must not be mixed up.
describe('refusalOf', () => {
  it.each<{ name: string; error: unknown; expected: SendRefusal }>([
    {
      name: 'the chip is out of reach',
      error: httpError('RECORD_NOT_FOUND'),
      expected: 'agent_unavailable',
    },
    {
      name: 'the conversation is missing or deleted',
      error: httpError('THREAD_NOT_FOUND'),
      expected: 'conversation_closed',
    },
    {
      name: 'the start is refused: the provider is disabled',
      error: new AgentsError('START_REFUSED', 'refused', {
        refusal: { reason: 'provider_disabled', model: 'some/model' },
      }),
      expected: 'model_unavailable',
    },
    {
      name: 'an unexpected error',
      error: new Error('boom'),
      expected: 'not_accepted',
    },
  ])('$name → $expected', ({ error, expected }) => {
    expect(refusalOf(error)).toBe(expected);
  });
});
