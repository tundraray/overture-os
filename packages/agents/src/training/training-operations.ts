import type { Logger } from '@overture-os/common';
import {
  ASSESSED_TASKS_MIN,
  TRAINER_BUILTIN_KEY,
  TRAINER_TASK_TYPE,
} from '@overture-os/contracts';
import {
  ConversationsRepository,
  ConversationTasksRepository,
  Db,
  RuntimeModelCallsRepository,
  TrainingsRepository,
} from '@overture-os/db';
import { TaskControl } from '@overture-os/runtime';
import { Inject, Injectable } from '@nestjs/common';

import type { AccessAudit, AccessGate } from '../access-gate';
import {
  ACCESS_AUDIT,
  ACCESS_GATE,
  AGENTS_LOGGER,
  RECORD_LIBRARY,
} from '../agents.tokens';
import { AgentsProviders } from '../model/providers/provider-registry';
import type { RecordLibrary } from '../start/record-library';
import {
  auditStartRefusal,
  resolveStart,
  type StartRefusal,
} from '../start/resolve-start';
import { History } from '../session/history';
import { Sessions } from '../session/sessions';
import { ToolRegistry } from '../tools/tool-registry';
import { POOL_TASKS } from './pool';
import { roundTasks } from './training-reads';
import {
  type AgentCreationDeps,
  createAgent,
} from '../operations/operation-support';

/**
 * What the start of a training takes: who starts it, the agent, its active version, the user's goal and, from the
 * settings, the cap and the number of past tasks of a round.
 */
export interface TrainingStartRequest {
  readonly ownerId: string;
  readonly agentId: string;
  readonly agentName: string;
  readonly baseVersion: { readonly id: string; readonly number: number };
  readonly goal: string | null;
  readonly capUsd: number;
  readonly pastTasks: number;
}

/** How the start of a training ends (design-training.md, Contract). */
export type TrainingStart =
  | { readonly kind: 'started'; readonly trainingId: string }
  | { readonly kind: 'running'; readonly trainingId: string }
  | { readonly kind: 'no_past_tasks' }
  | { readonly kind: 'refused'; readonly reason: StartRefusal['reason'] };

/** The start of a training: a `trainer` root (design-training.md, KD-1, Flow 1). A test run starts with `start_trainer`. */
@Injectable()
export class TrainingOperations {
  private readonly logger: Logger;
  private readonly creation: AgentCreationDeps;

  constructor(
    @Inject(Db) db: Db,
    @Inject(TaskControl)
    tasks: Pick<TaskControl, 'create'>,
    /** Writes the session of a started trainer in the transaction that creates its task. */
    @Inject(Sessions) sessions: Sessions,
    @Inject(ConversationsRepository)
    private readonly conversationRows: ConversationsRepository,
    @Inject(ConversationTasksRepository)
    private readonly sessionTaskRows: ConversationTasksRepository,
    @Inject(RuntimeModelCallsRepository)
    private readonly modelCallRows: Pick<
      RuntimeModelCallsRepository,
      'sumRuns'
    >,
    @Inject(History) private readonly history: Pick<History, 'after'>,
    @Inject(TrainingsRepository)
    private readonly trainingRows: Pick<
      TrainingsRepository,
      'insert' | 'unfinishedOf'
    >,
    @Inject(RECORD_LIBRARY) private readonly library: RecordLibrary,
    @Inject(ACCESS_GATE) private readonly access: AccessGate,
    @Inject(ToolRegistry)
    private readonly registry: Pick<ToolRegistry, 'declaredMcpTools'>,
    @Inject(AgentsProviders)
    private readonly providers: Pick<AgentsProviders, 'readyConnection'>,
    @Inject(ACCESS_AUDIT) private readonly audit: AccessAudit,
    @Inject(AGENTS_LOGGER) logger: Logger,
  ) {
    this.logger = logger.child({ service: 'agents.training' });
    this.creation = { db, tasks, sessions };
  }

  /**
   * Before the transaction: the round's past tasks, then the trainer's start on behalf of the starter. Then
   * one transaction in the engine's write order: the `trainer` task keyed by the agent first, its object and
   * conversation, the title, the pool, the `trainings` row and the audit record. A taken key writes nothing.
   */
  async start(request: TrainingStartRequest): Promise<TrainingStart> {
    const { ownerId, agentId, baseVersion, capUsd } = request;
    const startedAt = Date.now();
    const result = await this.trainingStart(request);
    this.logger.info('agents.training.start answered', {
      ownerId,
      agentId,
      baseVersionId: baseVersion.id,
      capUsd,
      outcome: 'ok',
      ...result,
      durationMs: Date.now() - startedAt,
    });
    return result;
  }

  private async trainingStart({
    ownerId,
    agentId,
    agentName,
    baseVersion,
    goal,
    capUsd,
    pastTasks,
  }: TrainingStartRequest): Promise<TrainingStart> {
    const tasks = await roundTasks(
      {
        conversationRows: this.conversationRows,
        access: this.access,
        registry: this.registry,
        history: this.history,
        modelCallRows: this.modelCallRows,
      },
      ownerId,
      agentId,
      pastTasks,
    );
    if (tasks.baseReplays.length < ASSESSED_TASKS_MIN)
      return { kind: 'no_past_tasks' };

    const resolution = await resolveStart(
      {
        ownerId,
        source: { kind: 'builtin', builtinKey: TRAINER_BUILTIN_KEY },
        callerModel: null,
      },
      { library: this.library, access: this.access, providers: this.providers },
    );
    if (resolution.kind === 'refused') {
      await auditStartRefusal(this.audit, resolution);
      return { kind: 'refused', reason: resolution.reason };
    }

    const title = `Training "${agentName}"`;
    const created = await createAgent(this.creation, {
      task: { type: TRAINER_TASK_TYPE, ownerId, exclusiveKey: agentId },
      start: {
        run: resolution.run,
        prompt: `Train the agent "${agentName}": the base is its version ${baseVersion.number}.${goal === null ? '' : ` The user's goal: ${goal}`}\nFollow your task list.`,
        description: title,
        // The trainer reasons at the model's lowest level; its agents inherit it (model-catalogue runtime KD-3).
        reasoning: 'off',
      },
      after: async (trainingId) => {
        await this.conversationRows.titleRootIfEmpty(
          trainingId,
          ownerId,
          title,
        );
        await this.sessionTaskRows.write(trainingId, {
          written: POOL_TASKS,
          deleted: [],
          lastNumber: POOL_TASKS.length,
        });
        await this.trainingRows.insert({
          id: trainingId,
          agentId,
          baseVersionId: baseVersion.id,
          capUsd,
          goal,
          baseReplays: tasks.baseReplays,
          roundEnds: [null],
        });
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
      this.logger.info('training started', {
        ownerId,
        agentId,
        trainingId: created.agentId,
        baseVersionId: baseVersion.id,
        capUsd,
        goalChars: goal?.length ?? 0,
        tasks: tasks.baseReplays.length,
        failedTasks: tasks.failed,
        reAskedTasks: tasks.reAsked,
      });
      return { kind: 'started', trainingId: created.agentId };
    }
    const running = (await this.trainingRows.unfinishedOf(agentId)).find(
      (row) => row.description === null,
    );
    if (running === undefined)
      throw new Error(
        `The trainer key of agent ${agentId} is taken, but no training of it runs`,
      );
    return { kind: 'running', trainingId: running.id };
  }
}
