import { Inject } from '@nestjs/common';

import { TASK_CREATE_TOOL, TASK_LIST_TOOLS } from '@overture-os/contracts';
import {
  AgentsRepository,
  ConversationTasksRepository,
  DocumentsRepository,
  RuntimeModelCallsRepository,
  SettingsRepository,
  TrainingsRepository,
  type SessionTask,
  type TrainingRow,
} from '@overture-os/db';
import { type StepContext, type StepMessage } from '@overture-os/runtime';

import { AgentsProviders } from '../../model';
import { ACCESS_GATE, type AccessGate } from '../../shared';
import type { StartDeps } from '../../start';
import { taskLine, type AgentTool } from '../../tools';
import { chatTurns, ModelAgent, type TurnEnd } from '../base';

import { TrainerTools } from './tools/trainer-tool-set';

/** The notice of an answer while the model's tasks of the pool are open. */
function openTasksNotice(tasks: readonly SessionTask[]): string {
  return [
    'You cannot finish yet: these tasks of your list are still open:',
    ...tasks.map(taskLine),
    'Do the work they name and mark each completed with task_update; then answer.',
  ].join('\n');
}

/**
 * What a training and a test run have in common, the `trainer` task type: the trainer works through the pool its start
 * wrote into its task list. It cannot add tasks, and the list rule keeps the pool's set and order and leaves the code
 * tasks to code. It is not a chat — no root tools — and not a deep agent — no notepad, no report rule. Its two kinds:
 * `TrainingAgent` improves an agent on its past tasks, `TestRunAgent` builds an agent with the user and tests it.
 */
export abstract class Trainer extends ModelAgent {
  /** The model calls of the runs under the trainer: their profiles and the training's spend. */
  @Inject(RuntimeModelCallsRepository)
  readonly modelCallRows!: Pick<
    RuntimeModelCallsRepository,
    'listTasks' | 'sumRuns'
  >;

  /** A trainer's training row, with its round's lists and a test run's tests. */
  @Inject(TrainingsRepository)
  readonly trainingRows!: Pick<
    TrainingsRepository,
    'find' | 'update' | 'availablePastTasks'
  >;

  /** The version its round proposed and the trained agent. */
  @Inject(AgentsRepository)
  readonly agentRows!: Pick<
    AgentsRepository,
    'findVersion' | 'trainingVersions' | 'findAny'
  >;

  /** The trainer's fixed task list (the pool of a training or a test run), written by its steps. */
  @Inject(ConversationTasksRepository)
  readonly sessionTaskRows!: Pick<
    ConversationTasksRepository,
    'list' | 'write'
  >;

  @Inject(TrainerTools) private readonly trainerTools!: TrainerTools;
  /** The report documents of past runs and replays. */
  @Inject(DocumentsRepository)
  readonly documentRows!: Pick<
    DocumentsRepository,
    'latestReport' | 'findInNotepad'
  >;

  /** `self_learning_settings`: the attempts, threshold and drop of a round, the threshold of a test. */
  @Inject(SettingsRepository)
  readonly settingsRows!: Pick<SettingsRepository, 'read'>;

  @Inject(ACCESS_GATE) private readonly access!: AccessGate;
  @Inject(AgentsProviders)
  private readonly providers!: Pick<AgentsProviders, 'readyConnection'>;

  /** The start check of its replays and test runs (`resolveStart`). */
  get startDeps(): StartDeps {
    return {
      library: this.library,
      access: this.access,
      providers: this.providers,
    };
  }

  /** `AGENT_MAX_DEPTH`: a replay or a test run is a child of the trainer. */
  get maxDepth(): number {
    return this.config.maxDepth;
  }

  /** The trainer's own tools (`TrainerTools`); its declaration picks those of its mode. */
  override get kindOwnTools(): readonly AgentTool[] {
    return this.trainerTools.tools;
  }

  /** A trainer changes nothing of the user's for real, a test run's either. */
  override get usesPluginActions(): boolean {
    return false;
  }

  /** Its model adds no task to the pool, so it is not offered `task_create`. */
  protected override get taskListTools(): readonly string[] {
    return TASK_LIST_TOOLS.filter((tool) => tool !== TASK_CREATE_TOOL);
  }

  /** A user's message to a training starts a new turn, as a chat's does. */
  override turnsAfterDelivery(
    turns: number,
    messages: readonly StepMessage[],
  ): number {
    return chatTurns(turns, messages);
  }

  /** The trainer's training row. */
  protected async trainingRow(ctx: StepContext): Promise<TrainingRow> {
    const row = await this.trainingRows.find(ctx.taskId);
    if (row === undefined) {
      throw new Error(`Trainer ${ctx.taskId} has no training row`);
    }

    return row;
  }

  /** The model's tasks of the pool still open keep its turn open with a notice naming them. */
  protected remindOf(
    ctx: StepContext,
    open: readonly SessionTask[],
    inFlight: TurnEnd['inFlight'],
  ): TurnEnd {
    ctx.logger.info('trainer reminded of open tasks', {
      agentId: ctx.taskId,
      rootId: ctx.rootId,
      ownerId: ctx.ownerId,
      stepNo: ctx.stepNo,
      openTasks: open.map((task) => task.number),
    });

    return {
      ending: { kind: 'notice', text: openTasksNotice(open) },
      inFlight,
    };
  }
}
