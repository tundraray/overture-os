import { AgentMessageKindSchema } from '@overture-os/contracts';
import type { StepContext, StepEffects } from '@overture-os/runtime';

import { hasOpenQuestion } from '../../session/task-tree';
import { agentOwner } from '../agent-state';
import type { BaseAgent } from '../base-agent';

import { waitsForOf, type ChildWaitingPayload } from './deliver';

type EnqueuedMessage = Parameters<StepEffects['enqueue']>[0];

/** Asks the user a question of the agent and, when a subagent begins to wait for him with it, tells its direct parent. */
export async function askTellingParent(
  agent: Pick<BaseAgent, 'tasks'>,
  ctx: StepContext,
  question: {
    readonly kind: string;
    ask(): Promise<string>;
    enqueue(message: EnqueuedMessage): Promise<{ readonly messageId: string }>;
  },
): Promise<string> {
  const parentId = await parentToTell(agent, ctx);
  const questionId = await question.ask();
  if (parentId === null) return questionId;
  const payload: ChildWaitingPayload = {
    agentId: ctx.taskId,
    waitsFor: waitsForOf(question.kind),
  };
  const sent = await question.enqueue({
    recipientId: parentId,
    kind: AgentMessageKindSchema.enum.child_waiting,
    payload,
    // A parent waiting for its children wakes to tell the user, unless it waits for him itself.
    wakesAwaiting: true,
  });
  ctx.logger.info('parent told the subagent waits for the user', {
    agentId: ctx.taskId,
    parentId,
    rootId: ctx.rootId,
    questionId,
    messageId: sent.messageId,
    waitsFor: payload.waitsFor,
  });
  return questionId;
}

/**
 * The parent to tell, read before the question is asked: `null` for a root and while another question of the agent still
 * waits — its open questions are its wait for the user, so there is no mark to keep.
 */
async function parentToTell(
  agent: Pick<BaseAgent, 'tasks'>,
  ctx: StepContext,
): Promise<string | null> {
  if (ctx.parentId === null) return null;
  const tree = await agent.tasks.listTree(ctx.rootId, agentOwner(ctx));
  return hasOpenQuestion(tree, ctx.taskId) ? null : ctx.parentId;
}
