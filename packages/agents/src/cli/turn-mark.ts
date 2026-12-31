import { randomUUID } from 'node:crypto';

import type { CliTurnMark, ConversationCli } from '@overture-os/db';

import type { CliAgent } from './cli-agent';

export const newMark = (fromSeq: number): CliTurnMark => ({
  id: randomUUID(),
  accepted: 0,
  fromSeq,
});

/** Marks a new turn with the messages from `fromSeq` on, in the transaction that has written them. */
export async function markTurn(
  agent: Pick<CliAgent, 'messageRows' | 'conversationRows'>,
  taskId: string,
  fromSeq: number,
): Promise<CliTurnMark> {
  const turn = newMark(fromSeq);

  const cli: Partial<ConversationCli> = {
    turn,
    lastTurnAfterSeq: await agent.messageRows.lastSeq(taskId),
  };

  await agent.conversationRows.update(taskId, { cli });
  return turn;
}
