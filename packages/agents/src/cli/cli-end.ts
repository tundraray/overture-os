import type { Logger } from '@overture-os/common';
import type { RuntimeInboxRepository } from '@overture-os/db';
import type { TaskEndHookInput } from '@overture-os/runtime';

import { agentOwner } from '../agent/agent-state';
import type { BaseAgent } from '../agent/base-agent';
import { isPress } from '../agent/step/deliver';
import { closedCliCalls, openCliCalls } from './cli-entries';
import { keepStopped, type StoppedMessagesDeps } from './stopped-messages';

/**
 * Closes the turn of a CLI whose task was stopped or failed with no step left to do it: the CLI's own open calls get
 * their results (those of plugins' actions are closed by the end of any agent), and the turn's mark goes, so the computer learns that it is over from the answer to its next events. A stop
 * also takes the queue off the task; after a failure the queue starts it again.
 */
export async function endCliTurn(
  deps: StoppedMessagesDeps & {
    readonly history: Pick<BaseAgent['history'], 'append' | 'visible'>;
    readonly conversationRows: Pick<BaseAgent['conversationRows'], 'update'>;
    readonly inboxRows: Pick<
      RuntimeInboxRepository,
      'listPending' | 'markDelivered'
    >;
    readonly logger: Logger;
  },
  end: TaskEndHookInput,
): Promise<void> {
  const { taskId, rootId, status } = end;
  if (status === 'completed') return;
  const open = openCliCalls(await deps.history.visible(taskId));
  await deps.history.append(
    taskId,
    closedCliCalls(
      open,
      status === 'stopped' ? 'interrupted' : 'unknown',
      end.finishedAt,
    ),
  );
  await deps.conversationRows.update(taskId, { cli: { turn: null } });
  const queued =
    status === 'stopped'
      ? (await deps.inboxRows.listPending(taskId)).filter(
          // The presses of buttons are closed as calls by the end of any agent.
          (message) => !isPress(message),
        )
      : [];
  if (queued.length > 0) {
    const ownerId = agentOwner(end);
    const { type, input } = await deps.tasks.get(taskId, ownerId);
    await keepStopped(deps, { taskId, rootId, ownerId, type, input }, queued);
    await deps.inboxRows.markDelivered(
      taskId,
      queued.map(({ messageId }) => messageId),
    );
  }
  deps.logger.info('cli turn closed by the end of its task', {
    taskId,
    rootId,
    status,
    openCalls: open.size,
    queued: queued.length,
  });
}
