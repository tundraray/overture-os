import { Inject, Injectable } from '@nestjs/common';

import type { Logger } from '@overture-os/common';
import { TRAINER_BUILTIN_KEY, TRAINER_TASK_TYPE } from '@overture-os/contracts';
import { ConversationsRepository, TrainingsRepository } from '@overture-os/db';

import { ACCESS_AUDIT, AGENTS_LOGGER, type AccessAudit } from '../../shared';
import { AgentStarts, type StartRefusal } from '../../start';

/**
 * What the start of a training takes: who starts it, the agent, the title and the first message of its conversation in
 * the user's language and his goal.
 */
export interface TrainingStartRequest {
  readonly ownerId: string;
  readonly agentId: string;
  readonly title: string;
  readonly firstMessage: string;
  readonly goal: string | null;
}

/** How the start of a training ends. */
export type TrainingStart =
  | { readonly kind: 'started'; readonly trainingId: string }
  | { readonly kind: 'running'; readonly trainingId: string }
  | { readonly kind: 'refused'; readonly reason: StartRefusal['reason'] };

/** The start of a training: a `trainer` root. A test run starts with `start_trainer`. */
@Injectable()
export class TrainingOperations {
  private readonly logger: Logger;

  constructor(
    @Inject(AgentStarts) private readonly starts: AgentStarts,
    @Inject(ConversationsRepository)
    private readonly conversationRows: Pick<
      ConversationsRepository,
      'titleRootIfEmpty'
    >,
    @Inject(TrainingsRepository)
    private readonly trainingRows: Pick<
      TrainingsRepository,
      'insert' | 'runningTraining'
    >,
    @Inject(ACCESS_AUDIT) private readonly audit: AccessAudit,
    @Inject(AGENTS_LOGGER) logger: Logger,
  ) {
    this.logger = logger.child({ service: 'agents.training' });
  }

  /**
   * The trainer's start on behalf of the starter, then one transaction in the engine's write order: the `trainer` task
   * keyed by the agent first, its object and conversation, the title, the `trainings` row and the audit record. A taken
   * key writes nothing.
   */
  async start(request: TrainingStartRequest): Promise<TrainingStart> {
    const { ownerId, agentId } = request;
    const startedAt = Date.now();
    const result = await this.trainingStart(request);

    this.logger.info('agents.training.start answered', {
      ownerId,
      agentId,
      goalChars: request.goal?.length ?? 0,
      outcome: 'ok',
      ...result,
      durationMs: Date.now() - startedAt,
    });

    return result;
  }

  private async trainingStart({
    ownerId,
    agentId,
    title,
    firstMessage,
    goal,
  }: TrainingStartRequest): Promise<TrainingStart> {
    const resolution = await this.starts.resolve(
      ownerId,
      { kind: 'builtin', builtinKey: TRAINER_BUILTIN_KEY },
      null,
    );

    if (resolution.kind === 'refused') {
      return { kind: 'refused', reason: resolution.reason };
    }

    const created = await this.starts.createAgent({
      task: { type: TRAINER_TASK_TYPE, ownerId, exclusiveKey: agentId },
      start: {
        run: resolution.run,
        prompt: firstMessage,
        description: title,
        // The trainer reasons at the model's lowest level; its agents inherit it.
        reasoning: 'off',
      },
      after: async (trainingId) => {
        await this.conversationRows.titleRootIfEmpty(
          trainingId,
          ownerId,
          title,
        );

        await this.trainingRows.insert({ id: trainingId, agentId, goal });

        await this.audit({
          kind: 'training_start',
          actor: ownerId,
          objectType: 'library_record',
          objectId: agentId,
          after: { trainingId },
          outcome: 'ok',
        });
      },
    });

    if (created !== null) {
      return { kind: 'started', trainingId: created.agentId };
    }

    const running = await this.trainingRows.runningTraining(agentId);

    if (running === undefined) {
      throw new Error(
        `The trainer key of agent ${agentId} is taken, but no training of it runs`,
      );
    }

    return { kind: 'running', trainingId: running.id };
  }
}
