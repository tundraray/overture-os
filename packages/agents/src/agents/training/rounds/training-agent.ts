import {
  AgentMessageKindSchema,
  CHILD_FINISHED_KIND,
  READ_SKILL_TOOL,
  SessionTaskStatusSchema,
  TRAINER_TOOLS,
  TRY_SCRIPT_TOOL,
} from '@overture-os/contracts';
import { type SessionTask, type TrainingRow } from '@overture-os/db';
import { type StepContext, type StepResult } from '@overture-os/runtime';

import { type Session } from '../../../session';
import { type Attendance } from '../../../tools';
import {
  continuationOf,
  FILES_AND_CODE,
  lastWord,
  noticeContent,
  stepLogFields,
  withPrelude,
  type AgentTask,
  type SessionHistory,
  type StepPrelude,
  type StepRequest,
  type TurnAnswer,
  type TurnEnd,
} from '../../base';
import { isModelTask } from '../pool';
import { Trainer } from '../trainer';
import { trainingClosedPatch } from '../trainer-end';

import {
  openAttemptOf,
  proposalClosed,
  roundSpend,
  stopRound,
  trainingMove,
  type TrainingMove,
} from './round-move';
import { runTrainerStep } from './trainer-step';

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

/**
 * The root of a training: it improves an agent on its past tasks, round by round. While a round's code part runs its
 * steps are code (`trainer-step.ts`, `trainingMove` in `round-move.ts`); a message of the user hands the turn back to
 * its model, which answers or starts a new round with `retrain`.
 */
export class TrainingAgent extends Trainer {
  /** The reads of the trained agent, the trial run and the proposal, and `read_skill` over the starter's skills. */
  protected override get kindTools(): readonly string[] {
    return [
      ...TRAINER_TOOLS,
      READ_SKILL_TOOL,
      TRY_SCRIPT_TOOL,
      ...FILES_AND_CODE,
    ];
  }

  /** A training asks nobody. */
  protected override attendanceOf(): Attendance {
    return { kind: 'nobody' };
  }

  /** The code's tasks of a training's pool, read at the start of each step: the pool grows with the attempts. */
  private codeTasks: readonly number[] = [];

  override async start(task: AgentTask): Promise<void> {
    this.codeTasks = (await this.sessionTaskRows.list(task.taskId))
      .filter((each) => !isModelTask(each))
      .map((each) => each.number);

    await super.start(task);
  }

  protected override get fixedTasks(): readonly number[] {
    return this.codeTasks;
  }

  /**
   * The hand-over is `trainingMove` over the facts of the latest round, read here: the model's step, or the round's code
   * step (`runTrainerStep`). The model's step that delivers a message of the user into a round stopped, capped or failed
   * before its end also ends the round `stopped` in its commit (`stopRound`). A model's step with nothing to answer
   * does not call the model (`answeredStep`).
   */
  override async modelStep(
    ctx: StepContext,
    session: Session,
    view: SessionHistory,
    request: StepRequest,
    prelude?: StepPrelude,
  ): Promise<StepResult> {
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
    ) {
      return result;
    }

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
      this.trainingRow(ctx),
      this.sessionTaskRows.list(ctx.taskId),
    ]);

    const ended = (row.roundEnds[row.round - 1] ?? null) !== null;
    const userMessage = !ended && (await this.userMessageInRound(ctx, row));
    const settled = ended || userMessage;
    const open = openAttemptOf(row);
    const proposing = open?.versionId === null;
    const closed = proposing && proposalClosed(pool, open);

    const reserveReached =
      !settled && proposing && !closed && (await this.reserveReached(ctx, row));

    const move = trainingMove({
      training: row,
      userMessage,
      proposalClosed: closed,
      reserveReached,
    });

    ctx.logger.info('training move', {
      trainingId: row.id,
      round: row.round,
      move,
      ended,
      userMessage,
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

  /** The window's rest — the cap less the training's spend — is no more than the spend of the round's base replays. */
  private async reserveReached(
    ctx: StepContext,
    row: Pick<TrainingRow, 'capUsd' | 'baseReplays'>,
  ): Promise<boolean> {
    const spend = await roundSpend(this, ctx, row.baseReplays);
    return row.capUsd - spend.spentUsd <= spend.baseReplaysUsd;
  }

  /**
   * Its own rule: the model's tasks of the pool still open keep its turn open with a notice naming them; the code tasks
   * are not its to close.
   */
  override async endOfTurn(
    ctx: StepContext,
    answer: TurnAnswer,
  ): Promise<TurnEnd> {
    const end = await super.endOfTurn(ctx, answer);
    if (end.ending.kind !== 'complete' && end.ending.kind !== 'empty_answer') {
      return end;
    }

    const row = await this.trainingRow(ctx);
    // A round with its end, or one a message of the user took over, leaves its tasks: the model answers and finishes.
    if (
      (row.roundEnds[row.round - 1] ?? null) !== null ||
      (await this.userMessageInRound(ctx, row))
    ) {
      return end;
    }

    const open = (await this.sessionTaskRows.list(ctx.taskId)).filter(
      (task) =>
        task.status !== SessionTaskStatusSchema.enum.completed &&
        isModelTask(task),
    );

    // The model's part of the round is done, whatever it said: the next step is code's.
    if (open.length === 0) {
      return {
        ending: { kind: 'notice', text: ROUND_GOES_ON },
        inFlight: end.inFlight,
      };
    }
    if (end.ending.kind === 'empty_answer') return end;

    return this.remindOf(ctx, open, end.inFlight);
  }
}
