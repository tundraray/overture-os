import type { StepContext } from '@overture-os/runtime';

import { agentOwner } from '../agent/agent-state';
import { signalConversation } from '../session/conversation-signal';

import type { CliAgent } from './cli-agent';

/** Tells the readers of new entries: the step goes on, so no change of its task does. */
export const tellEntries = (
  agent: Pick<CliAgent, 'signals'>,
  ctx: Pick<StepContext, 'taskId' | 'rootId' | 'ownerId'>,
): Promise<void> =>
  signalConversation(agent.signals, {
    ownerId: agentOwner(ctx),
    event: {
      type: 'change',
      data: { threadId: ctx.rootId, kind: 'entries', agentId: ctx.taskId },
    },
  });
