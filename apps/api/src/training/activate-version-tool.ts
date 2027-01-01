import { Inject, Injectable, type OnModuleInit } from '@nestjs/common';
import { z } from 'zod';

import {
  done,
  refused,
  ToolRegistry,
  type OutsideAgentTool,
} from '@overture-os/agents';
import { LOGGER, type Logger } from '@overture-os/common';
import { ACTIVATE_VERSION_TOOL } from '@overture-os/contracts';

import { errorCodeOf } from '../common';

import { ActivationRefused } from './training.errors';
import { TrainingService } from './training.service';

const ActivateVersionArgsSchema = z.object({
  version: z
    .number()
    .int()
    .min(1)
    .describe('The number of a version of the agent'),
});

type ActivateVersionArgs = z.infer<typeof ActivateVersionArgsSchema>;

/** The refusals of the checks an activation shares with the training's routes, in the trainer's words. */
const SHARED_REFUSALS: Readonly<Record<string, string>> = {
  TRAINING_FORBIDDEN: 'The user has no right to activate versions.',
  TRAINING_NOT_FOUND: 'The user has no access to this conversation any more.',
  RECORD_NOT_FOUND: 'The agent is not created yet or was deleted.',
};

/** What the trainer reads of a refused activation; `undefined` — the error is no refusal. */
const refusalText = (error: unknown): string | undefined =>
  error instanceof ActivationRefused
    ? error.message
    : SHARED_REFUSALS[errorCodeOf(error)];

/** `activate_version`, the trainer's tool that switches on a version of the agent it works on, for the training's starter. */
@Injectable()
export class ActivateVersionTool implements OnModuleInit {
  private readonly logger: Logger;

  private readonly tool: OutsideAgentTool<ActivateVersionArgs> = {
    name: ACTIVATE_VERSION_TOOL,
    description:
      "Make a version the agent's active one: its new runs start on it. Any version of the agent will do, checked or not, the one saved by hand or active before too.",
    argsSchema: ActivateVersionArgsSchema,
    mode: 'outside',
    execute: async ({ args: { version }, caller, callId }) => {
      const call = { trainingId: caller.agentId, callId, version };

      try {
        const before = await this.training.activate(
          caller.ownerId,
          caller.agentId,
          version,
        );

        this.logger.info('version activated', { ...call, before });
        return done(
          `Version ${version} is active. Before it version ${before} was.`,
        );
      } catch (error) {
        const text = refusalText(error);
        if (text === undefined) throw error;

        this.logger.info('activation refused', { ...call, reason: text });
        return refused(text);
      }
    },
  };

  constructor(
    @Inject(ToolRegistry) private readonly registry: ToolRegistry,
    private readonly training: TrainingService,
    @Inject(LOGGER) logger: Logger,
  ) {
    this.logger = logger.child({ service: 'training.activate_version' });
  }

  onModuleInit(): void {
    this.registry.register(this.tool);
  }
}
