import type { Logger } from '@overture-os/common';
import {
  AGENTS_ACTION_PLAN_CONFIRMATION,
  PROPOSE_STEPS_TOOL,
  type ProposeStepsArgs,
  ProposeStepsArgsSchema,
} from '@overture-os/contracts';

import type { OutsideAgentTool } from './tool';

const DESCRIPTION = [
  'Propose to the employee the order of steps you will take, when their message is in plan mode and answering it needs changes.',
  'List the steps in order, one short sentence each. The employee approves or rejects them on a card.',
  'On approval you may act: every tool is available again, and changing calls still ask their own confirmation. On rejection keep only reading and answer in text.',
].join('\n');

/** What the model reads when the employee approved the steps (turn-context KD-4, AC-03.3). */
const APPROVED_TEXT =
  'The employee approved these steps. Carry them out now; each changing call still asks its own confirmation.';

/**
 * `propose_steps` (turn-context design-server.md, KD-4, Flow 2): the main chat's order of steps for a message sent
 * in plan mode, always on a card of the kind `agents.action_plan` with the steps of the arguments, never edited.
 * The call runs only on the employee's approval and tells the model to act; a rejection closes it `rejected`
 * in the tools step. The steps stay out of the log.
 */
export function createProposeStepsTool(deps: {
  readonly logger: Logger;
}): OutsideAgentTool<ProposeStepsArgs> {
  const logger = deps.logger.child({ service: 'agents.action_plan' });
  return {
    name: PROPOSE_STEPS_TOOL,
    description: DESCRIPTION,
    argsSchema: ProposeStepsArgsSchema,
    mode: 'outside',
    confirmation: {
      kind: AGENTS_ACTION_PLAN_CONFIRMATION,
      content: (args) => ({ steps: args.steps }),
      editableArgs: false,
    },
    loggedArgs: (args) => ({
      steps: Array.isArray(args.steps) ? args.steps.length : null,
    }),
    async execute({ args, caller, callId }) {
      logger.info('order of steps approved', {
        agentId: caller.agentId,
        rootId: caller.rootId,
        ownerId: caller.ownerId,
        callId,
        steps: args.steps.length,
      });
      return { kind: 'done', outcome: 'success', text: APPROVED_TEXT };
    },
  };
}
