import type { StepContext } from '@overture-os/runtime';

import type { CatalogueLines } from '../start/chat-listing';
import { type RecordHeader } from '../start/record-library';
import { agentLines } from '../start/run-definition';
import { REPORT_BLOCK_RULE } from '../tools/presentation/report-block';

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

  /** Beside the skills of `BaseAgent`, the agents of its version's `agents` its owner's list holds now. */
  override async catalogueLines(
    ctx: StepContext,
    listed: readonly RecordHeader[],
  ): Promise<CatalogueLines> {
    return {
      ...(await super.catalogueLines(ctx, listed)),
      agents: agentLines(this.definition.agents, listed),
    };
  }
}
