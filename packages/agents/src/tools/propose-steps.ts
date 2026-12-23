import type { Logger } from '@overture-os/common';
import {
  AGENTS_ACTION_PLAN_CONFIRMATION,
  PROPOSE_STEPS_TOOL,
  type ProposeStepsArgs,
  ProposeStepsArgsSchema,
} from '@overture-os/contracts';

import type { OutsideAgentTool } from './tool';

const DESCRIPTION = [
  'Propose to the user the order of steps you will take, when plan mode is on and the request needs changes. When it is not on, the call is refused.',
  'List the steps in order, one short sentence each. The user approves or rejects them on a card.',
  'On approval plan mode ends and you may act; changing calls still ask their own confirmation. On rejection keep only reading and answer in text.',
].join('\n');

/** What the model reads when the user approved the steps (turn-context KD-4, AC-03.3). */
const APPROVED_TEXT =
  'The user approved these steps. Carry them out now; each changing call still asks its own confirmation.';

/**
 * `propose_steps` (turn-context design-server.md, KD-4, Flow 2): the main chat's order of steps for a message sent
 * in plan mode, always on a card of the kind `agents.action_plan` with the steps of the arguments, never edited.
 * The call runs only on the user's approval and tells the model to act; a rejection closes it `rejected`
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
