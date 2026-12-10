import { type RecordHeader } from '../start/record-library';
import type { StepContext } from '@overture-os/runtime';

import { agentLines } from '../start/run-definition';
import { REPORT_BLOCK_RULE } from '../tools/presentation/report-block';
import type { ToolDeclaration } from '../tools/tool';
import { BaseAgent } from './base-agent';
import { withCoreAgentPolicy } from './core-policy';

/**
 * The ordinary agent, the `agent` task type: runs an agent's version — an agent of the catalogue started by
 * `start_agent`, or a fork — and a team member of a deep agent's version. Everything it does is the shared step
 * of `BaseAgent`; what it may call (`start_agent`, the version's tools and servers) is the data of its version.
 */
export class Agent extends BaseAgent {
  /**
   * Structured answer protocols (including the judge) keep their exact role instructions; a free answer gets the
   * shared policy and the form of a visual report its report may carry (generative-ui design, KD-6).
   */
  override get executionPrompt(): string {
    return (this.input.answerFields?.length ?? 0) > 0
      ? this.definition.prompt
      : withCoreAgentPolicy(
          `${this.definition.prompt}\n\n${REPORT_BLOCK_RULE}`,
        );
  }

  /**
   * The declaration lists whom the agent may start as its owner sees the catalogue now (data-model
   * design-agents.md, KD-6): the agents of its version's `agents` the owner's list holds, beside the skill
   * catalogue of `BaseAgent` — from the same list, with no read of its own (plugins design-skills.md, KD-2).
   */
  override async offeredDeclaration(
    ctx: StepContext,
    listed: readonly RecordHeader[],
  ): Promise<ToolDeclaration> {
    const declaration = await super.offeredDeclaration(ctx, listed);
    const { agents } = this.definition;
    if (agents.length === 0) return declaration;
    return { ...declaration, startable: agentLines(agents, listed) };
  }
}
