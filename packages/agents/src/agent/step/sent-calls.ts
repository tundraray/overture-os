import type { Logger } from '@overture-os/common';
import { TaskStatusSchema, ToolCallStateSchema } from '@overture-os/contracts';
import type { TaskEndHookInput } from '@overture-os/runtime';

import { lostEnding } from '../../session/call-records';
import { isDelegated, openCalls } from '../../session/call-state';
import type { BaseAgent } from '../base-agent';
import { readParkedCalls } from './parked-calls';

/**
 * Closes the calls an ended agent had sent and got no answer to, in the end's transaction: an external one is
 * «unknown», so a later repeat finds it; a code run is «interrupted», and the open calls of its script are «unknown».
 * A call that never went out stays open for the next step, and so does a sent `task` call, which waits for its
 * subagents.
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
    if (call.state !== ToolCallStateSchema.enum.sending || isDelegated(call))
      continue;
    const ending = lostEnding(
      call,
      status === TaskStatusSchema.enum.stopped ? 'stopped' : 'restarted',
    );
    await agent.callRecords.close(taskId, call, ending);
    agent.logger.info('sent call of an ended agent closed', {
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
