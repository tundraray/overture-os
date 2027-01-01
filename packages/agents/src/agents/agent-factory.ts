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

import { agentTaskInputOf } from '../session';
import { AGENTS_LOGGER } from '../shared';

import { Agent } from './agent';
import type { BaseAgent } from './base';
import { AssistantAgent, ChatAgent } from './chat';
import { CliAgent } from './cli';
import { DeepAgent } from './deep';
import { MemoryReview } from './review';
import { TestRunAgent, TrainingAgent } from './training';

/** The agent class of each agent task type. */
const AGENT_CLASSES: Readonly<Record<string, Type<BaseAgent>>> = {
  [CHAT_TASK_TYPE]: ChatAgent,
  [ASSISTANT_TASK_TYPE]: AssistantAgent,
  [AGENT_TASK_TYPE]: Agent,
  [DEEP_AGENT_TASK_TYPE]: DeepAgent,
  [TRAINER_TASK_TYPE]: TrainingAgent,
  [MEMORY_REVIEW_TASK_TYPE]: MemoryReview,
  [CLI_AGENT_TASK_TYPE]: CliAgent,
};

/** The class of a task's agent, by the task's type; a trainer's input tells a test run from a training. */
function agentClassOf({
  type,
  input,
}: Pick<StepContext, 'type' | 'input'>): Type<BaseAgent> | undefined {
  return type === TRAINER_TASK_TYPE && agentTaskInputOf(input).testRun === true
    ? TestRunAgent
    : AGENT_CLASSES[type];
}

/**
 * Runs a step of an agent task: builds the agent of its class (`agentClassOf`) with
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
    const agentClass = agentClassOf(ctx);
    if (agentClass === undefined) {
      throw new Error(
        `Task ${ctx.taskId} of type "${ctx.type}" is not an agent's`,
      );
    }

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
