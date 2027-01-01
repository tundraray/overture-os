import {
  ASK_USER_TOOL,
  READ_SKILL_TOOL,
  SessionTaskStatusSchema,
  TEST_RUN_TOOLS,
  TRAINER_TOOLS,
  TRY_SCRIPT_TOOL,
} from '@overture-os/contracts';
import { type StepContext, type StepResult } from '@overture-os/runtime';

import { type Session } from '../../../session';
import { type Attendance } from '../../../tools';
import {
  FILES_AND_CODE,
  type SessionHistory,
  type StepPrelude,
  type StepRequest,
  type TurnAnswer,
  type TurnEnd,
} from '../../base';
import { TEST_RUN_FIXED_TASKS, TEST_RUN_MODEL_TASKS } from '../pool';
import { Trainer } from '../trainer';

import { nextTestRunMove, relayNote, runTestRunStep } from './test-run-step';

/**
 * The trainer of a test run, the chat's sub-agent: it builds an agent with the user and tests it in rounds. Its own
 * tools and pool, and the hand-over between the model and code of `test-run-step.ts`. It talks with the user only
 * through its cards — `ask_user`, `offer_agent`, `propose_plan` — and nothing below it asks him anything.
 */
export class TestRunAgent extends Trainer {
  /** The tools of a test run, `read_skill` over the skills of the user who started it, and the trial run. */
  protected override get kindTools(): readonly string[] {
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

  /** It asks the user itself. */
  protected override attendanceOf(): Attendance {
    return { kind: 'user' };
  }

  protected override get fixedTasks(): readonly number[] {
    return TEST_RUN_FIXED_TASKS;
  }

  /** The hand-over is `testRunMove`: the model's step or the round's code step (`runTestRunStep`). */
  override async modelStep(
    ctx: StepContext,
    session: Session,
    view: SessionHistory,
    request: StepRequest,
    prelude?: StepPrelude,
  ): Promise<StepResult> {
    const next = await nextTestRunMove(this, ctx);
    return next.move.kind === 'model'
      ? super.modelStep(ctx, session, view, request, prelude)
      : runTestRunStep(this, ctx, next, view, prelude);
  }

  /**
   * The model's tasks of the pool still open keep its turn open with a notice naming them. Without an agent yet there is
   * no such work: an answer without calls ends the run.
   */
  override async endOfTurn(
    ctx: StepContext,
    answer: TurnAnswer,
  ): Promise<TurnEnd> {
    const end = await super.endOfTurn(ctx, answer);
    if (end.ending.kind !== 'complete') return end;

    const { agentId } = await this.trainingRow(ctx);
    if (agentId === null) return end;

    const open = (await this.sessionTaskRows.list(ctx.taskId)).filter(
      (task) =>
        task.status !== SessionTaskStatusSchema.enum.completed &&
        TEST_RUN_MODEL_TASKS.includes(task.number),
    );

    if (open.length > 0) return this.remindOf(ctx, open, end.inFlight);

    return {
      ...end,
      ending: {
        ...end.ending,
        report: `${end.ending.report}\n\n${relayNote(ctx.taskId)}`,
      },
    };
  }
}
