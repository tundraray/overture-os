import type { StepContext, StepEffects, Task } from '@overture-os/runtime';

import { agentOwner } from '../../session';
import { startChild, type StartChildRequest } from '../../tools';

import type { RunText } from './assessment/judge';
import { answerOf, runsOf } from './assessment/past-run';
import type { Trainer } from './trainer';

/** A run the trainer's step starts in its commit, and its place in the round: the test or the past task by `index`. */
export type Launch = StartChildRequest & {
  readonly callId: string;
  readonly place: 'base' | 'replay' | 'test' | 'judge';
  readonly index: number;
};

/** Starts a run of the round as a child of the trainer and answers its id. */
export async function startRun(
  trainer: Trainer,
  ctx: StepContext,
  effects: StepEffects,
  round: number,
  { place, index, callId, ...request }: Launch,
): Promise<string> {
  const runId = await startChild(
    { sessions: trainer.sessions, maxDepth: trainer.maxDepth },
    { effects, caller: trainer.caller, callId },
    request,
  );

  ctx.logger.info('training run started', {
    trainingId: ctx.taskId,
    round,
    place,
    task: index + 1,
    runId,
    model: request.run.model,
  });

  return runId;
}

/**
 * What a finished run answered: its report document — the newest marked report since its start — or else its short
 * answer or its error; `null` when it has none.
 */
export async function runAnswer(
  trainer: Pick<Trainer, 'documentRows'>,
  run: Task,
): Promise<string | null> {
  const report = await trainer.documentRows.latestReport(run.taskId);

  const document =
    report === undefined
      ? undefined
      : await trainer.documentRows.findInNotepad(
          { runId: run.taskId },
          report.id,
        );

  return document?.text ?? answerOf(run);
}

/** A completed run as the judge reads it. */
export async function runText(
  trainer: Trainer,
  ctx: StepContext,
  run: Task,
): Promise<RunText> {
  return {
    answer: (await runAnswer(trainer, run)) ?? '',
    calls: JSON.stringify(
      await runsOf(trainer, run.taskId, ctx.rootId, agentOwner(ctx)),
    ),
  };
}
