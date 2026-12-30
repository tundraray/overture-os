import {
  AgentMessageKindSchema,
  ASK_USER_TOOL,
  CHILD_FINISHED_KIND,
  READ_SKILL_TOOL,
  SessionTaskStatusSchema,
  TASK_CREATE_TOOL,
  TASK_LIST_TOOLS,
  TEST_RUN_TOOLS,
  TRAINER_TOOLS,
  TRY_SCRIPT_TOOL,
} from '@overture-os/contracts';
import {
  AgentsRepository,
  ConversationTasksRepository,
  DocumentsRepository,
  RuntimeModelCallsRepository,
  type SessionTask,
  SettingsRepository,
  type TrainingRow,
  TrainingsRepository,
} from '@overture-os/db';
import {
  isFinished,
  type StepContext,
  type StepMessage,
  type StepResult,
} from '@overture-os/runtime';
import { Inject } from '@nestjs/common';

import type { AccessGate } from '../access-gate';
import { agentOwner, type SessionHistory } from '../agent/agent-state';
import { continuationOf, withPrelude } from '../agent/step/prelude';
import { type AgentTask, BaseAgent } from '../agent/base-agent';
import { chatTurns } from '../agent/step/deliver';
import type { TurnAnswer, TurnEnd } from '../agent/step/model-step';
import { stepLogFields, type StepPrelude } from '../agent/step/step-common';
import type { StepRequest } from '../agent/step/step-request';
import type { Attendance } from '../tools/tool';
import { agentTaskInputOf, type Session } from '../session/sessions';
import { lastWord, noticeContent } from '../agent/rules/turn-rules';
import { taskLine } from '../tools/task-list/task-list-rules';
import type { AgentTool } from '../tools/tool';
import { TrainerTools } from './trainer-tool-set';
import { FILES_AND_CODE } from '../agent/own-tools';
import {
  isModelTask,
  TEST_RUN_FIXED_TASKS,
  TEST_RUN_MODEL_TASKS,
} from './pool';
import { nextTestRunMove, relayNote, runTestRunStep } from './test-run-step';
import { ACCESS_GATE } from '../agents.tokens';
import { AgentsProviders } from '../model/providers/provider-registry';
import type { StartDeps } from '../start/resolve-start';
import {
  openAttemptOf,
  proposalClosed,
  roundSpend,
  stopRound,
  type TrainingMove,
  trainingMove,
} from './round-move';
import { runTrainerStep, trainingClosedPatch } from './trainer-step';

/**
 * The trainer, the `trainer` task type: the root of a training, or the chat's sub-agent in a test run (self-learning
 * design-training.md, KD-1). It is not a chat — no root tools — and not a deep agent — no notepad, no report rule. It works through the pool its
 * start wrote into its task list: it cannot add tasks, and the list rule keeps the pool's set and order and
 * leaves the code tasks to code. While a round's code part runs its steps are code (`trainer-step.ts`,
 * `trainingMove` in `round-move.ts`); a message of the user hands the turn back to its model, which answers or starts a new round
 * with `retrain`. With `testRun` in its task input it runs a test run instead (design-test-run.md, KD-1): its
 * own tools and pool, and the hand-over between the model and code of `test-run-step.ts`; it
 * talks with the user only through its cards — `ask_user`, `offer_agent`, `propose_plan` — and nothing below it asks
 * him anything.
 */
export class Trainer extends BaseAgent {
  /** The model calls of the runs under the trainer: their profiles and the training's spend. */
  @Inject(RuntimeModelCallsRepository)
  readonly modelCallRows!: Pick<
    RuntimeModelCallsRepository,
    'listTasks' | 'sumTasks'
  >;
  /** A trainer's training row, with its round's lists and a test run's tests. */
  @Inject(TrainingsRepository)
  readonly trainingRows!: Pick<
    TrainingsRepository,
    'find' | 'update' | 'writeTests' | 'availablePastTasks'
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

  /**
   * Its reads of the trained agent, the trial run and the proposal, which no other kind declares, and `read_skill` over
   * the skills of the user who started it, in both modes.
   */
  protected override get kindTools(): readonly string[] {
    if (this.input.testRun === true) {
      const [, , , , definition, propose, , listModels] = TRAINER_TOOLS;
      return [
        ...TEST_RUN_TOOLS,
        ASK_USER_TOOL,
        definition,
        propose,
        listModels,
        READ_SKILL_TOOL,
        TRY_SCRIPT_TOOL,
        ...FILES_AND_CODE,
      ];
    }
    return [
      ...TRAINER_TOOLS,
      READ_SKILL_TOOL,
      TRY_SCRIPT_TOOL,
      ...FILES_AND_CODE,
    ];
  }

  /** The trainer of a test run asks the user itself; a training's asks nobody. */
  protected override attendanceOf(): Attendance {
    return { kind: this.input.testRun === true ? 'user' : 'nobody' };
  }

  /** A trainer changes nothing of the user's for real, a test run's either. */
  override get usesPluginActions(): boolean {
    return false;
  }

  /** Its model adds no task to the pool (design-task-list.md «Список тренера»), so it is not offered `task_create`. */
  protected override get taskListTools(): readonly string[] {
    return TASK_LIST_TOOLS.filter((tool) => tool !== TASK_CREATE_TOOL);
  }

  /** The code's tasks of a training's pool, read at the start of each step: the pool grows with the attempts. */
  private codeTasks: readonly number[] = [];

  override async start(task: AgentTask): Promise<void> {
    if (agentTaskInputOf(task.input).testRun !== true)
      this.codeTasks = (await this.sessionTaskRows.list(task.taskId))
        .filter((each) => !isModelTask(each))
        .map((each) => each.number);
    await super.start(task);
  }

  protected override get fixedTasks(): readonly number[] {
    return this.input.testRun === true ? TEST_RUN_FIXED_TASKS : this.codeTasks;
  }

  /**
   * A test run's hand-over is `testRunMove`; a training's is `trainingMove` (design-training.md, KD-2) over the facts
   * of its latest round, read here: the model's step, or the round's code step (`runTrainerStep`). The model's step
   * that delivers a message of the user into a round stopped, capped or failed before its end also ends the round
   * `stopped` in its commit (`stopRound`). A model's step with nothing to answer does not call the model
   * (`answeredStep`).
   */
  override async modelStep(
    ctx: StepContext,
    session: Session,
    view: SessionHistory,
    request: StepRequest,
    prelude?: StepPrelude,
  ): Promise<StepResult> {
    if (this.input.testRun === true) {
      const next = await nextTestRunMove(this, ctx);
      return next.move.kind === 'model'
        ? super.modelStep(ctx, session, view, request, prelude)
        : runTestRunStep(this, ctx, next, view, prelude);
    }
    const { move, row, pool, ended } = await this.nextTrainingMove(ctx);
    if (move === 'code') return runTrainerStep(this, ctx, row, prelude);
    const answered = await this.answeredStep(ctx, view, request, prelude);
    if (answered !== undefined) return answered;
    const result = await super.modelStep(ctx, session, view, request, prelude);
    // A message reaching a round stopped, capped or failed before its end ends the round `stopped`.
    if (
      ended ||
      !delivers(ctx) ||
      continuationOf({ session, messages: ctx.messages }) === undefined
    )
      return result;
    const inner = result.commit;
    return {
      ...result,
      commit: async (effects) => {
        await stopRound(this, ctx, row, pool);
        await inner?.(effects);
      },
    };
  }

  /** A training whose model has nothing to answer asks it for no summary either, unless the user asked for one. */
  override async compactionStep(
    ctx: StepContext,
    session: Session,
    view: SessionHistory,
    request: StepRequest,
    prelude?: StepPrelude,
  ): Promise<StepResult> {
    const mayBeAnswered =
      this.input.testRun !== true &&
      !this.compaction.manual &&
      (await this.nextTrainingMove(ctx)).move === 'model';
    const answered = mayBeAnswered
      ? await this.answeredStep(ctx, view, request, prelude)
      : undefined;
    return (
      answered ?? super.compactionStep(ctx, session, view, request, prelude)
    );
  }

  /**
   * The step of a model that has already answered and brings only ends of runs, as when a run of the round ends after
   * the user was answered: its last answer ends the turn by the same rule (`endOfTurn`), without a model call.
   * `undefined` — the model owes an answer.
   */
  private async answeredStep(
    ctx: StepContext,
    view: SessionHistory,
    request: StepRequest,
    prelude: StepPrelude | undefined,
  ): Promise<StepResult | undefined> {
    const startedAt = Date.now();
    // A retry delivers no entry, and the model is still to be asked.
    const bringsMore =
      request.delivered.length > 0 ||
      ctx.messages.some((message) => message.kind !== CHILD_FINISHED_KIND);
    const text = bringsMore ? null : finalAnswerOf(view);
    if (text === null) return undefined;
    const { ending, inFlight } = await this.endOfTurn(ctx, {
      answerFields: [],
      text,
      cutOff: false,
      continues: prelude?.patch.closed === false,
      turnEnded: true,
      goesOnFromCut: false,
      remindedOfReport: false,
    });
    if (ending.kind === 'empty_answer') return undefined;
    const result = this.answeredResult(ctx, ending);
    ctx.logger.info(
      'agent step finished',
      stepLogFields(ctx, 'answered', startedAt, result.outcome, {
        unfinishedChildren: inFlight.unfinished,
        pendingChildNotices: inFlight.pending,
      }),
    );
    return withPrelude(this, ctx, result, prelude);
  }

  /** What a step without a model call returns and writes for the end of the turn. */
  private answeredResult(
    ctx: StepContext,
    ending: Exclude<TurnEnd['ending'], { kind: 'empty_answer' }>,
  ): StepResult {
    switch (ending.kind) {
      case 'wait':
        return { outcome: 'wait', commit: async () => {} };
      case 'notice':
        return {
          outcome: 'continue',
          commit: async () => {
            await this.history.append(ctx.taskId, [
              { kind: 'notice', content: noticeContent(ending) },
            ]);
          },
        };
      case 'complete':
        return {
          outcome: 'complete',
          result: { report: ending.report, document: ending.document },
          commit: async () => {
            await this.conversationRows.update(
              ctx.taskId,
              trainingClosedPatch(),
            );
          },
        };
    }
  }

  /** Who does the training's next step (`trainingMove`), with the facts of its latest round it was decided by. */
  private async nextTrainingMove(ctx: StepContext): Promise<{
    readonly move: TrainingMove;
    readonly row: TrainingRow;
    readonly pool: readonly SessionTask[];
    /** The round has its end. */
    readonly ended: boolean;
  }> {
    const [row, pool] = await Promise.all([
      this.trainingRows.find(ctx.taskId),
      this.sessionTaskRows.list(ctx.taskId),
    ]);
    if (row === undefined)
      throw new Error(`Trainer ${ctx.taskId} has no training row`);
    const ended = (row.roundEnds[row.round - 1] ?? null) !== null;
    const userMessage = !ended && (await this.userMessageInRound(ctx, row));
    const settled = ended || userMessage;
    const open = openAttemptOf(row);
    const proposing = open !== undefined && open.versionId === null;
    const closed = proposing && proposalClosed(pool, open);
    // An attempt opens only once the base replays have ended.
    const baseReplayed =
      settled || open !== undefined || (await this.baseReplayed(ctx, row));
    const reserveReached =
      !settled && proposing && !closed && (await this.reserveReached(ctx, row));
    const move = trainingMove({
      training: row,
      userMessage,
      baseReplayed,
      proposalClosed: closed,
      reserveReached,
    });
    ctx.logger.info('training move', {
      trainingId: row.id,
      round: row.round,
      move,
      ended,
      userMessage,
      baseReplayed,
      openAttempt: open?.number ?? null,
      proposalClosed: closed,
      reserveReached,
    });
    return { move, row, pool, ended };
  }

  /**
   * A message of the user after the latest round's start: this step delivers one, or the conversation's last message
   * is the user's and newer than the start.
   */
  private async userMessageInRound(
    ctx: StepContext,
    row: Pick<TrainingRow, 'id' | 'roundStartedAt'>,
  ): Promise<boolean> {
    if (delivers(ctx)) return true;
    const last = await this.history.lastMessage(row.id);
    return (
      last?.kind === AgentMessageKindSchema.enum.user_message &&
      last.createdAt > row.roundStartedAt
    );
  }

  /** Every task of the round is excluded or its base replay has ended. */
  private async baseReplayed(
    ctx: StepContext,
    row: Pick<TrainingRow, 'baseReplays'>,
  ): Promise<boolean> {
    const ended = await Promise.all(
      row.baseReplays.map(
        async (replay) =>
          replay.excluded !== null ||
          (replay.replayId !== null &&
            isFinished(
              (await this.tasks.get(replay.replayId, agentOwner(ctx))).status,
            )),
      ),
    );
    return ended.every(Boolean);
  }

  /** The window's rest — the cap less the training's spend — is no more than the spend of the round's base replays. */
  private async reserveReached(
    ctx: StepContext,
    row: Pick<TrainingRow, 'capUsd' | 'baseReplays'>,
  ): Promise<boolean> {
    const spend = await roundSpend(this, ctx, row.baseReplays);
    return row.capUsd - spend.spentUsd <= spend.baseReplaysUsd;
  }

  /** A user's message to a training starts a new turn, as a chat's does (trainer-continue KD-5). */
  override turnsAfterDelivery(
    turns: number,
    messages: readonly StepMessage[],
  ): number {
    return chatTurns(turns, messages);
  }

  /**
   * Its own rule (design-task-list.md «Список тренера»): the model's tasks of the pool still open keep its turn open
   * with a notice naming them; the code tasks are not its to close. In a test run without an agent yet there is no
   * such work: an answer without calls ends the run.
   */
  override async endOfTurn(
    ctx: StepContext,
    answer: TurnAnswer,
  ): Promise<TurnEnd> {
    const testRun = this.input.testRun === true;
    const end = await super.endOfTurn(ctx, answer);
    if (end.ending.kind !== 'complete' && end.ending.kind !== 'empty_answer')
      return end;
    const row = await this.trainingRows.find(ctx.taskId);
    if (row === undefined)
      throw new Error(`Trainer ${ctx.taskId} has no training row`);
    if (testRun && row.agentId === null) return end;
    // A round with its end, or one a message of the user took over, leaves its tasks: the model answers and finishes.
    if (
      !testRun &&
      ((row.roundEnds[row.round - 1] ?? null) !== null ||
        (await this.userMessageInRound(ctx, row)))
    )
      return end;
    const open = (await this.sessionTaskRows.list(ctx.taskId)).filter(
      (task) =>
        task.status !== SessionTaskStatusSchema.enum.completed &&
        (testRun
          ? TEST_RUN_MODEL_TASKS.includes(task.number)
          : isModelTask(task)),
    );
    // The model's part of the round is done, whatever it said: the next step is code's.
    if (open.length === 0 && !testRun)
      return {
        ending: { kind: 'notice', text: ROUND_GOES_ON },
        inFlight: end.inFlight,
      };
    if (end.ending.kind === 'empty_answer') return end;
    if (open.length === 0)
      return {
        ...end,
        ending: {
          ...end.ending,
          report: `${end.ending.report}\n\n${relayNote(ctx.taskId)}`,
        },
      };
    ctx.logger.info('trainer reminded of open tasks', {
      agentId: ctx.taskId,
      rootId: ctx.rootId,
      ownerId: ctx.ownerId,
      stepNo: ctx.stepNo,
      openTasks: open.map((task) => task.number),
    });
    return {
      ending: { kind: 'notice', text: openTasksNotice(open) },
      inFlight: end.inFlight,
    };
  }
}

/** The text of the model's answer without calls that is the last word; `null` — the last word is not such an answer. */
function finalAnswerOf(view: SessionHistory): string | null {
  const last = lastWord(view.entries);
  return last?.kind === 'model_answer' && last.content.toolCalls.length === 0
    ? last.content.text
    : null;
}

/** The step delivers a message of the user. */
function delivers(ctx: Pick<StepContext, 'messages'>): boolean {
  return ctx.messages.some(
    (message) => message.kind === AgentMessageKindSchema.enum.user_message,
  );
}

const ROUND_GOES_ON =
  'Your tasks of this round are done; the platform goes on with the round.';

/** The notice of an answer while the model's tasks of the pool are open. */
function openTasksNotice(tasks: readonly SessionTask[]): string {
  return [
    'You cannot finish yet: these tasks of your list are still open:',
    ...tasks.map(taskLine),
    'Do the work they name and mark each completed with task_update; then answer.',
  ].join('\n');
}
