import { AgentsError } from '@overture-os/agents';
import type { DelayedRefusal } from '@overture-os/contracts';
import { RuntimeError } from '@overture-os/runtime';
import { libraryError } from '../../library/library.errors';
import { trainingError } from '../../training/training.errors';
import { httpError, threadNotFound } from '../chat.errors';
import { claimSends, type ClaimSource, refusalOf } from './delayed-message';

// composer-context Invariant 2: a claim never sends a row that is gone, and the pass never sends a refused row —
// only «send now» does.
describe('claimSends', () => {
  it.each<{
    name: string;
    source: ClaimSource;
    held: { refusal: DelayedRefusal | null } | undefined;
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

// composer-context KD-7, DC-8: the refusal a send's error leaves on the row.
describe('refusalOf', () => {
  it.each<{ name: string; error: unknown; expected: DelayedRefusal }>([
    {
      name: 'the chip is out of reach',
      error: libraryError('RECORD_NOT_FOUND'),
      expected: 'agent_unavailable',
    },
    {
      name: 'the conversation is missing or deleted',
      error: threadNotFound(),
      expected: 'conversation_closed',
    },
    {
      name: 'the conversation was deleted during the send',
      error: new AgentsError('AGENT_NOT_FOUND', 'gone'),
      expected: 'conversation_closed',
    },
    {
      name: 'the root task is gone',
      error: new RuntimeError('TASK_NOT_FOUND', 'gone'),
      expected: 'conversation_closed',
    },
    {
      name: 'a trainer takes no message now',
      error: trainingError('TRAINER_NOT_ACCEPTING', 'working'),
      expected: 'conversation_closed',
    },
    {
      name: 'a file of the message is gone',
      error: httpError('FILE_NOT_FOUND'),
      expected: 'not_accepted',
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
