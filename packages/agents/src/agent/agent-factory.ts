import { Inject, Injectable, type Type } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';

import type { Logger } from '@overture-os/common';
import {
  AGENT_TASK_TYPE,
  ASSISTANT_TASK_TYPE,
  CHAT_TASK_TYPE,
  CLI_AGENT_TASK_TYPE,
  DEEP_AGENT_TASK_TYPE,
  MEMORY_REVIEW_TASK_TYPE,
  TRAINER_TASK_TYPE,
} from '@overture-os/contracts';
import type { StepContext, StepResult } from '@overture-os/runtime';

import { AGENTS_LOGGER } from '../agents.tokens';
import { CliAgent } from '../cli/cli-agent';
import { DeepAgent } from '../deep/deep-agent';
import { MemoryReview } from '../review/memory-review';
import { Trainer } from '../training/trainer';

import { Agent } from './agent';
import { AssistantAgent } from './assistant-agent';
import type { BaseAgent } from './base-agent';
import { ChatAgent } from './chat-agent';

/** The agent class of each agent task type. */
const AGENT_CLASSES: Readonly<Record<string, Type<BaseAgent>>> = {
  [CHAT_TASK_TYPE]: ChatAgent,
  [ASSISTANT_TASK_TYPE]: AssistantAgent,
  [AGENT_TASK_TYPE]: Agent,
  [DEEP_AGENT_TASK_TYPE]: DeepAgent,
  [TRAINER_TASK_TYPE]: Trainer,
  [MEMORY_REVIEW_TASK_TYPE]: MemoryReview,
  [CLI_AGENT_TASK_TYPE]: CliAgent,
};

/**
 * Runs a step of an agent task (agent-launch.md): builds the agent of the class its task type names with
 * `ModuleRef.create`, which fills the class's `@Inject` properties, lets it enter its session by the task's id
 * (`BaseAgent.start`) and runs its step. A new task, a task after a restart and the next step of a running task
 * take this one path: whoever launched the agent has written its task and its session, and nothing is kept
 * between steps.
 */
@Injectable()
export class AgentFactory {
  private readonly logger: Logger;

  constructor(
    @Inject(ModuleRef) private readonly moduleRef: ModuleRef,
    @Inject(AGENTS_LOGGER) logger: Logger,
  ) {
    this.logger = logger.child({ service: 'agents.factory' });
  }

  /** The step of the task's agent. A start that throws fails the step with `handler_error`. */
  async step(ctx: StepContext): Promise<StepResult> {
    const startedAt = Date.now();
    const agentClass = AGENT_CLASSES[ctx.type];
    if (agentClass === undefined)
      throw new Error(
        `Task ${ctx.taskId} of type "${ctx.type}" is not an agent's`,
      );
    const agent = await this.moduleRef.create(agentClass);
    await agent.start(ctx);
    this.logger.info('agent started for its step', {
      agentId: ctx.taskId,
      rootId: ctx.rootId,
      ownerId: ctx.ownerId,
      type: ctx.type,
      stepNo: ctx.stepNo,
      durationMs: Date.now() - startedAt,
    });
    return agent.step(ctx);
  }
}
