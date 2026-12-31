import { expect, it, vi } from 'vitest';

import type { CliAttachment, DesktopAddress } from '@overture-os/agents';
import { createLogger } from '@overture-os/common';
import type { ConversationsRepository } from '@overture-os/db';

import { DesktopChannels } from './desktop-channels';
import { DesktopTurns } from './desktop-turns';

const ANNA = '00000000-0000-4000-8000-000000000001';
const BORIS = '00000000-0000-4000-8000-000000000002';
const LAPTOP = '00000000-0000-4000-8000-0000000000a1';
const OFFICE = '00000000-0000-4000-8000-0000000000a2';
const CONVERSATION = '00000000-0000-4000-8000-0000000000c1';
const OTHER = '00000000-0000-4000-8000-0000000000c2';
const TURN = '00000000-0000-4000-8000-0000000000d1';
const address: DesktopAddress = { ownerId: ANNA, installationId: LAPTOP };

const batch = (conversationId: string) => ({
  conversationId,
  events: [{ number: 1, kind: 'end', outcome: 'completed', messageIds: [] }],
  requests: [],
});

/** The server with one running turn of Anna's laptop, a step attached to it or not. */
function server(attached: boolean) {
  const channels = new DesktopChannels();

  const conversations = {
    find: async (id: string) =>
      id === CONVERSATION
        ? {
            ownerId: ANNA,
            cli: { installationId: LAPTOP, turn: { id: TURN } },
          }
        : undefined,
  } as unknown as ConversationsRepository;

  const turns = new DesktopTurns(
    channels,
    conversations,
    createLogger({ sinks: [], minLevel: 'error' }),
  );

  const accept = vi.fn(async () => ({ accepted: 1 }));
  const reject = vi.fn(async () => {});
  channels.open(address).subscribe();

  if (attached) {
    void turns.attach({
      address,
      turn: {
        turnId: TURN,
        conversationId: CONVERSATION,
        placeId: CONVERSATION,
        executor: 'codex',
        messages: [],
        stop: false,
      },
      waitMs: 1000,
      signal: new AbortController().signal,
      accept,
      reject,
    } satisfies CliAttachment);
  }

  return { turns, accept, reject };
}

// Catches: another employee, computer, conversation or turn writes into a history, or the app drops the events of a turn
// that only waits for its next step.
it.each([
  { by: 'the step', status: 409, attached: false },
  { by: 'another employee', status: 410, ownerId: BORIS },
  { by: 'another computer', status: 410, installationId: OFFICE },
  { by: 'another conversation', status: 410, conversationId: OTHER },
  { by: 'an unknown turn', status: 410, turnId: OTHER },
])(
  'refuses events without or of $by with $status',
  async ({
    status,
    attached = true,
    ownerId = ANNA,
    installationId = LAPTOP,
    conversationId = CONVERSATION,
    turnId = TURN,
  }) => {
    const { turns, accept } = server(attached);

    await expect(
      turns.take({ ownerId, installationId }, turnId, batch(conversationId)),
    ).rejects.toMatchObject({ status });

    expect(accept).not.toHaveBeenCalled();
  },
);

// Catches: a turn whose events cannot be read goes on for ever.
it('ends the turn on a batch the contract does not allow', async () => {
  const { turns, reject } = server(true);

  await expect(
    turns.take(address, TURN, {
      ...batch(CONVERSATION),
      events: [{ number: 1, kind: 'unheard' }],
    }),
  ).rejects.toMatchObject({ status: 400 });

  expect(reject).toHaveBeenCalledOnce();
});
