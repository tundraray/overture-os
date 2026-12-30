import type { StepContext, StepResult } from '@overture-os/runtime';

import type { BaseAgent } from '../base-agent';
import { entriesOf } from './deliver';
import { stepLogFields } from './step-common';

/** The step kind in the step log. */
const STEP_KIND = 'press';

/**
 * Writes the messages of a step that takes a press of a button with no call open: the press becomes an open call, and
 * the next step runs it as it runs a call of the model. A message beside it is written too, so its answer sees the
 * result.
 */
export function openPresses(
  agent: BaseAgent,
  ctx: StepContext,
  /** The turn counter before the messages. */
  turns: number,
  startedAt: number,
): StepResult {
  ctx.logger.info(
    'agent step finished',
    stepLogFields(ctx, STEP_KIND, startedAt, 'continue', {
      messages: ctx.messages.length,
    }),
  );
  return {
    outcome: 'continue',
    commit: async () => {
      await agent.history.append(ctx.taskId, await entriesOf(agent, ctx));
      await agent.conversationRows.update(ctx.taskId, {
        turns: agent.turnsAfterDelivery(turns, ctx.messages),
      });
    },
  };
}

/** The conversation is at rest after a press: the step waits for the next message, the model is not called. */
export function waitAtRest(ctx: StepContext, startedAt: number): StepResult {
  ctx.logger.info(
    'agent step finished',
    stepLogFields(ctx, STEP_KIND, startedAt, 'wait'),
  );
  return { outcome: 'wait' };
}
