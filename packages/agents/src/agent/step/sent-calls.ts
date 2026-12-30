import type { Logger } from '@overture-os/common';
import { ToolCallStateSchema } from '@overture-os/contracts';
import type { TaskEndHookInput } from '@overture-os/runtime';

import { endingAtEnd, isActionCall } from '../../session/call-records';
import { isDelegated, openCalls } from '../../session/call-state';
import { agentOwner } from '../agent-state';
import type { BaseAgent } from '../base-agent';

import { readParkedCalls } from './parked-calls';

/**
 * Closes the calls an ended agent had sent and got no answer to, in the end's transaction: an external one is
 * «unknown», so a later repeat finds it; a code run is «interrupted», and the open calls of its script are «unknown».
 * A call that never went out stays open for the next step, but one of a plugin's action, which no later step runs. A
 * sent `task` call waits for its subagents.
 */
export async function closeSentCalls(
  agent: Pick<BaseAgent, 'tasks'> & {
    readonly history: Pick<BaseAgent['history'], 'visible' | 'unansweredCards'>;
    readonly callRecords: Pick<BaseAgent['callRecords'], 'close'>;
    readonly logger: Logger;
  },
  end: Pick<TaskEndHookInput, 'taskId' | 'rootId' | 'ownerId' | 'status'>,
): Promise<void> {
  const { taskId, rootId, ownerId, status } = end;
  if (status === 'completed') return;
  const visible = openCalls(await agent.history.visible(taskId));
  // A parked call may stand before the last compaction, where the visible history does not show it.
  const parked = await readParkedCalls(agent, end);
  const open = new Map(
    [...parked.map(({ call }) => call), ...visible].map((call) => [
      call.callId,
      call,
    ]),
  );
  for (const call of open.values()) {
    const wasSent = call.state === ToolCallStateSchema.enum.sending;
    if (isDelegated(call) || !(wasSent || isActionCall(call))) continue;
    const ending = endingAtEnd(call, status);
    await agent.callRecords.close(
      { agentId: taskId, rootId, ownerId: agentOwner(end) },
      call,
      ending,
    );
    agent.logger.info('open call of an ended agent closed', {
      agentId: taskId,
      rootId,
      ownerId,
      status,
      callId: call.callId,
      tool: call.tool,
      server: call.server,
      sentAt: call.sentAt,
      outcome: ending.outcome,
    });
  }
}
