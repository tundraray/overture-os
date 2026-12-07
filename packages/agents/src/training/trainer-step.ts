import {
  type Comparison,
  type SessionTaskStatus,
  SessionTaskStatusSchema,
  type TrainingRound,
} from '@overture-os/contracts';
import type {
  AgentTrainingRow,
  SessionPatch,
  SessionTasksWrite,
  TrainingRow,
} from '@overture-os/db';
import {
  isFinished,
  type StepContext,
  type StepEffects,
  type StepResult,
  type Task,
} from '@overture-os/runtime';

import { agentOwner, type SessionHistory } from '../agent/agent-state';
import type { Trainer } from './trainer';
import { entriesOf, reportOf, startsTurn } from '../agent/step/deliver';
import { withPrelude } from '../agent/step/prelude';
import type { StepPrelude } from '../agent/step/step-common';
import {
  auditStartRefusal,
  resolveStart,
  type StartRefusal,
} from '../start/resolve-start';
import type { RunStart } from '../start/run-definition';
import { startChild } from '../tools/agents/start-child';
import {
  type Decision,
  JUDGE_ANSWER_FIELDS,
  judgeStart,
  pairBrief,
  pairVerdictOf,
  proposedFirstOf,
} from './judge';
import { runsOf } from './past-run';
import { POOL_TASKS } from './pool';
import { type RunStatuses, withStoppedPairsReset } from './stopped-runs';
import { reAsksOf } from './training-reads';

/** The pool's task the model ends its work with: the proposal (design-training.md). */
export const PROPOSAL_TASK = 4;
const REPLAY_TASK = 5;
/** The pool's last task, closed by the code that sums the round up. */
export const SUMMARY_TASK = 6;
const PAST_DELETED = 'The past task was deleted.';

/** A training or a test run ended: the trainer's session closed with its turn counter reset. */
export function trainingClosedPatch(): SessionPatch {
  return { turns: 0, closed: true };
}

const { completed, in_progress: inProgress } = SessionTaskStatusSchema.enum;

/** A pair's two replays to start, or why they cannot start. */
type ReplayStart =
  | {
      readonly kind: 'start';
      readonly base: RunStart;
      readonly proposed: RunStart;
      readonly prompt: string;
      readonly description: string;
    }
  | { readonly kind: 'refused'; readonly refusal: StartRefusal }
  | { readonly kind: 'deleted' };

/** The one pair this step decided. */
interface Judged {
  readonly index: number;
  readonly decision: Decision;
}

/** The pool's tasks with new statuses; the other tasks stay, the trainer adds none. */
function poolWrite(
  statuses: readonly (readonly [number, SessionTaskStatus])[],
): SessionTasksWrite {
  return {
    written: statuses.map(([number, status]) => ({
      ...POOL_TASKS[number - 1]!,
      status,
    })),
    deleted: [],
    lastNumber: POOL_TASKS.length,
  };
}

function needsStart(comparison: Comparison): boolean {
  return comparison.baseReplayId === null && comparison.verdict === null;
}

/**
 * The list with this step's verdicts: a refused start or a deleted past task decides its element `not_compared`,
 * the judged pair gets its decision, an element decided already keeps its verdict. Replay ids stay as given.
 */
function withVerdicts(
  comparisons: readonly Comparison[],
  starts: ReadonlyMap<number, ReplayStart>,
  judged: readonly Judged[],
): Comparison[] {
  return comparisons.map((comparison, index) => {
    if (comparison.verdict !== null) return comparison;
    const start = needsStart(comparison) ? starts.get(index) : undefined;
    if (start?.kind === 'refused')
      return {
        ...comparison,
        verdict: 'not_compared',
        reason: `The replays could not start: ${start.refusal.reason}.`,
      };
    if (start?.kind === 'deleted')
      return {
        ...comparison,
        verdict: 'not_compared',
        reason: PAST_DELETED,
      };
    const decided = judged.find((each) => each.index === index);
    return decided === undefined
      ? comparison
      : { ...comparison, ...decided.decision };
  });
}

/**
 * The text of the model's last answer with text: its explanation when it proposed no version. The answer that carries
 * the closing call often holds only that call, its explanation written in the answer before it.
 */
export function lastAnswerText(view: SessionHistory): string {
  const answer = view.entries.findLast(
    (entry) => entry.kind === 'model_answer' && entry.content.text !== '',
  );
  return answer?.kind === 'model_answer' ? answer.content.text : '';
}

/** Who does a training's next step (trainer-continue design-server.md, KD-5). */
export type TrainingMove = 'model' | 'code';

/**
 * The hand-over of a training between the model and code (KD-5): code only while the round's code part runs — the
 * review ended (a version proposed or task 4 closed), task 6 is open and no message of the user came after the
 * round's version: none delivered by this step and none in the history table after the successful
 * `propose_version`. Otherwise the model.
 */
export function trainingMove(state: {
  readonly versionProposed: boolean;
  readonly proposalClosed: boolean;
  readonly summaryClosed: boolean;
  /** The step delivers a message of the user. */
  readonly messageDelivered: boolean;
  /** In the history table, `propose_version` succeeded after the user's last message. */
  readonly proposedSinceLastMessage: boolean;
}): TrainingMove {
  if (state.summaryClosed || state.messageDelivered) return 'model';
  if (!state.versionProposed && !state.proposalClosed) return 'model';
  if (state.versionProposed && !state.proposedSinceLastMessage) return 'model';
  return 'code';
}

/** The outcome of a round with a version: its number and the number of pairs with each verdict (KD-7). */
function roundOf(
  version: number,
  comparisons: readonly Comparison[],
): TrainingRound {
  const count = (verdict: Comparison['verdict']) =>
    comparisons.filter((comparison) => comparison.verdict === verdict).length;
  return {
    version,
    proposedBetter: count('proposed_better'),
    baseBetter: count('base_better'),
    equal: count('equal'),
    notCompared: count('not_compared'),
  };
}

/** The summary of a round whose pairs are all decided: the counts of the verdicts. */
function summaryOf(
  version: number,
  comparisons: readonly Comparison[],
): string {
  const round = roundOf(version, comparisons);
  return `Version ${version} proposed. Compared on ${comparisons.length} past tasks: better ${round.proposedBetter}, worse ${round.baseBetter}, equal ${round.equal}, not compared ${round.notCompared}.`;
}

/**
 * The `notice` that sums a round with a version up in the trainer's history (KD-7): for the model, the summary and
 * each pair's verdict with its reason; for the feed, `trainingRound`.
 */
function roundNotice(version: number, comparisons: readonly Comparison[]) {
  return {
    kind: 'notice' as const,
    content: {
      text: [
        summaryOf(version, comparisons),
        ...comparisons.map(
          (comparison, index) =>
            `Past task ${index + 1}: ${comparison.verdict} — ${comparison.reason ?? ''}`,
        ),
      ].join('\n'),
      trainingRound: roundOf(version, comparisons),
    },
  };
}

/**
 * The trainer's step once the model proposed a version or closed the proposal task (design-training.md, KD-3,
 * KD-4, Flow 2): code only, no call of the trainer's model.
 *
 * - A step that delivers a `retry` first resets every pair a stop cut off (`withStoppedPairsReset`, trainer-continue
 *   KD-3): its two replays start again in this step.
 * - No version proposed → tasks 5 and 6 completed, a `notice` with `trainingRound: null` (the feed's line "nothing to
 *   improve"), the trainer completes with the model's last answer.
 * - Otherwise, before the commit: the two replays of every element not started yet — the base and the proposed
 *   version, the past run's name and task, the version's model or else the past run's, one `resolveStart` on
 *   behalf of the starter for both; a past task deleted meanwhile is not replayed — and one judge call for one
 *   pair whose two replays have finished.
 * - In the commit: the comparison list read again after the task row is held, the replays started as children
 *   (`replay:{n}:base` / `replay:{n}:proposed` as their start call) and their ids, this step's verdicts, the whole
 *   list written back, task 4 completed. Then all pairs decided → tasks 5 and 6 completed and the trainer
 *   completes; another pair ready → the next step judges it; else task 5 in progress and the trainer waits: each
 *   replay's `child_finished` wakes it.
 *
 * Only this step writes the list and steps of one task never overlap, so a step repeated after a lost commit
 * starts nothing twice and a decision is written once. A step cut off by a stop or the cap leaves without writes.
 */
export async function runTrainerStep(
  trainer: Trainer,
  ctx: StepContext,
  row: TrainingRow,
  view: SessionHistory,
  prelude: StepPrelude | undefined,
): Promise<StepResult> {
  const version =
    row.proposedVersionId === null
      ? undefined
      : await trainer.agentRows.findVersion(row.proposedVersionId);
  if (row.proposedVersionId !== null && version === undefined)
    throw new Error(
      `Training ${row.id} lost its version ${row.proposedVersionId}`,
    );
  const { agentId, baseVersionId } = row;
  if (agentId === null || baseVersionId === null)
    throw new Error(`Training ${row.id} has no agent`);
  // A training's code step starts a turn only with a `retry`: a message of the user hands the turn to the model.
  const statuses = startsTurn(ctx.messages)
    ? await replayStatuses(trainer, ctx, row.comparisons)
    : new Map<string, never>();
  const training = {
    ...row,
    agentId,
    baseVersionId,
    comparisons: withStoppedPairsReset(row.comparisons, statuses),
  };
  const restarted = training.comparisons.filter(
    (comparison, index) => comparison !== row.comparisons[index],
  ).length;
  const delivered = await entriesOf(trainer, ctx);

  if (version === undefined) {
    ctx.logger.info('training ended without a version', {
      trainingId: training.id,
      agentId: training.agentId,
    });
    return withPrelude(
      trainer,
      ctx,
      {
        outcome: 'complete',
        result: { report: lastAnswerText(view), document: null },
        commit: async () => {
          await trainer.history.append(ctx.taskId, [
            ...delivered,
            {
              kind: 'notice',
              content: {
                text: 'The training ended without a new version.',
                trainingRound: null,
              },
            },
          ]);
          await trainer.sessionTaskRows.write(
            ctx.taskId,
            poolWrite([
              [REPLAY_TASK, completed],
              [SUMMARY_TASK, completed],
            ]),
          );
          await trainer.conversationRows.update(
            ctx.taskId,
            trainingClosedPatch(),
          );
        },
      },
      prelude,
    );
  }

  const starts = await replayStarts(trainer, ctx, training, version.id);
  const { judged, starts: judgeStarts } = await judgeNext(
    trainer,
    ctx,
    training,
  );
  const judgeResolution =
    judgeStarts.length === 0 ? undefined : await judgeStart(trainer, ctx);
  if (judgeResolution?.kind === 'refused')
    for (const { index } of judgeStarts)
      judged.push({
        index,
        decision: {
          verdict: 'not_compared',
          reason: `The judge could not start: ${judgeResolution.reason}.`,
        },
      });

  const settled = withVerdicts(training.comparisons, starts, judged);
  const done = settled.every((comparison) => comparison.verdict !== null);
  const commit = async (effects: StepEffects) => {
    await trainer.history.append(ctx.taskId, delivered);
    const fresh = (await trainer.trainingRows.find(training.id))!;
    const comparisons = withVerdicts(
      withStoppedPairsReset(fresh.comparisons, statuses),
      starts,
      judged,
    );
    for (const [index, comparison] of comparisons.entries()) {
      const start = needsStart(comparison) ? starts.get(index) : undefined;
      if (start?.kind !== 'start') continue;
      const startReplay = (kind: 'base' | 'proposed') =>
        startChild(
          { sessions: trainer.sessions, maxDepth: trainer.maxDepth },
          {
            effects,
            caller: trainer.caller,
            callId: `replay:${index + 1}:${kind}`,
          },
          {
            run: start[kind],
            prompt: start.prompt,
            description: start.description,
          },
        );
      const baseReplayId = await startReplay('base');
      const proposedReplayId = await startReplay('proposed');
      ctx.logger.info('replays started', {
        trainingId: training.id,
        pair: index + 1,
        baseReplayId,
        proposedReplayId,
        model: start.base.model,
      });
      comparisons[index] = { ...comparison, baseReplayId, proposedReplayId };
    }
    for (const start of starts.values())
      if (start.kind === 'refused')
        await auditStartRefusal(trainer.audit, start.refusal);
    if (judgeResolution?.kind === 'started')
      for (const { index, prompt } of judgeStarts) {
        const comparison = comparisons[index]!;
        if (comparison.verdict !== null || comparison.judgeRunId !== null)
          continue;
        const judgeRunId = await startChild(
          { sessions: trainer.sessions, maxDepth: trainer.maxDepth },
          { effects, caller: trainer.caller, callId: `judge:${index + 1}` },
          {
            run: judgeResolution.run,
            prompt,
            description: `Judge of pair ${index + 1}`,
            answerFields: JUDGE_ANSWER_FIELDS,
          },
        );
        ctx.logger.info('pair judge started', {
          trainingId: training.id,
          pair: index + 1,
          judgeRunId,
          model: judgeResolution.run.model,
        });
        comparisons[index] = { ...comparison, judgeRunId };
      }
    if (judgeResolution?.kind === 'refused')
      await auditStartRefusal(trainer.audit, judgeResolution);
    await trainer.trainingRows.writeComparisons(training.id, comparisons);
    for (const [index, comparison] of comparisons.entries()) {
      if (
        comparison.verdict !== null &&
        fresh.comparisons[index]!.verdict === null
      )
        ctx.logger.info('pair decided', {
          trainingId: training.id,
          pair: index + 1,
          verdict: comparison.verdict,
        });
    }
    await trainer.sessionTaskRows.write(
      ctx.taskId,
      poolWrite(
        done
          ? [
              [PROPOSAL_TASK, completed],
              [REPLAY_TASK, completed],
              [SUMMARY_TASK, completed],
            ]
          : [
              [PROPOSAL_TASK, completed],
              [REPLAY_TASK, inProgress],
            ],
      ),
    );
    if (!done) return;
    await trainer.history.append(ctx.taskId, [
      roundNotice(version.number, comparisons),
    ]);
    await trainer.conversationRows.update(ctx.taskId, trainingClosedPatch());
  };

  const count = (kind: ReplayStart['kind']) =>
    [...starts.values()].filter((start) => start.kind === kind).length;
  ctx.logger.info('trainer step', {
    trainingId: training.id,
    pairsRestarted: restarted,
    replaysStarted: count('start'),
    startsRefused: count('refused'),
    pastDeleted: count('deleted'),
    pairsJudged: judged.length,
    judgesStarted: judgeResolution?.kind === 'started' ? judgeStarts.length : 0,
    done,
  });
  if (done)
    return withPrelude(
      trainer,
      ctx,
      {
        outcome: 'complete',
        result: { report: summaryOf(version.number, settled), document: null },
        commit,
      },
      prelude,
    );
  return withPrelude(trainer, ctx, { outcome: 'wait', commit }, prelude);
}

/** The statuses of the replays of the pairs without a verdict, read for the reset of the pairs a stop cut off (KD-3). */
async function replayStatuses(
  trainer: Pick<Trainer, 'tasks'>,
  ctx: StepContext,
  comparisons: readonly Comparison[],
): Promise<RunStatuses> {
  const ids = comparisons.flatMap((comparison) =>
    comparison.verdict === null
      ? [
          comparison.baseReplayId,
          comparison.proposedReplayId,
          comparison.judgeRunId,
        ].filter((id): id is string => id !== null)
      : [],
  );
  const tasks = await Promise.all(
    ids.map((id) => trainer.tasks.get(id, agentOwner(ctx))),
  );
  return new Map(tasks.map((task) => [task.taskId, task.status]));
}

/**
 * The replays of the elements not started yet (KD-3): a deep agent's run of the past task on the base and on the
 * proposed version, under the past run's name and description, each on its version's model or else the past run's,
 * each checked by `resolveStart` on behalf of the starter; a refusal of either refuses the pair. A past task its owner
 * deleted is not replayed.
 */
async function replayStarts(
  trainer: Trainer,
  ctx: StepContext,
  training: AgentTrainingRow,
  proposedVersionId: string,
): Promise<Map<number, ReplayStart>> {
  const starts = new Map<number, ReplayStart>();
  if (!training.comparisons.some(needsStart)) return starts;
  const [baseVersion, proposedVersion] = await Promise.all([
    trainer.startDeps.library.version(training.baseVersionId),
    trainer.startDeps.library.version(proposedVersionId),
  ]);
  for (const [index, comparison] of training.comparisons.entries()) {
    if (!needsStart(comparison)) continue;
    const live = await trainer.conversationRows.pastTasks(training.agentId, {
      limit: 1,
      conversationId: comparison.pastConversationId,
    });
    if (live.length === 0) {
      starts.set(index, { kind: 'deleted' });
      continue;
    }
    const past = await trainer.sessions.get(comparison.pastConversationId);
    if (past === undefined)
      throw new Error(
        `Past task ${comparison.pastConversationId} has no session`,
      );
    const resolve = (version: typeof baseVersion) =>
      resolveStart(
        {
          ownerId: agentOwner(ctx),
          source: {
            kind: 'restart',
            run: {
              version,
              name: past.name,
              subagent: null,
              model: version.content.model ?? past.model,
            },
          },
          callerModel: null,
        },
        trainer.startDeps,
      );
    const base = await resolve(baseVersion);
    const proposed =
      base.kind === 'refused' ? base : await resolve(proposedVersion);
    starts.set(
      index,
      base.kind === 'refused'
        ? { kind: 'refused', refusal: base }
        : proposed.kind === 'refused'
          ? { kind: 'refused', refusal: proposed }
          : {
              kind: 'start',
              base: base.run,
              proposed: proposed.run,
              prompt: await trainer.history.taskText(
                comparison.pastConversationId,
              ),
              description: past.description,
            },
    );
  }
  return starts;
}

/** A judge to start on a pair whose replays both finished: the pair's index and the judge's task. */
interface PairJudgeStart {
  readonly index: number;
  readonly prompt: string;
}

/**
 * What this step does about the pairs without a verdict (KD-4; judge-agent KD-2, KD-3): a pair with a replay that
 * ended neither completed nor failed — stopped — or whose past task was deleted is `not_compared`; a pair whose
 * replays both finished gets a judge started, blind, with both answers and their tool calls in its task; a finished
 * judge decides its pair.
 */
async function judgeNext(
  trainer: Trainer,
  ctx: StepContext,
  training: AgentTrainingRow,
): Promise<{ judged: Judged[]; starts: PairJudgeStart[] }> {
  const judged: Judged[] = [];
  const starts: PairJudgeStart[] = [];
  const owner = agentOwner(ctx);
  for (const [index, comparison] of training.comparisons.entries()) {
    const { baseReplayId, proposedReplayId, verdict, judgeRunId } = comparison;
    if (verdict !== null || baseReplayId === null || proposedReplayId === null)
      continue;
    const proposedFirst = proposedFirstOf(comparison.pastConversationId);
    if (judgeRunId !== null) {
      const judge = await trainer.tasks.get(judgeRunId, owner);
      if (!isFinished(judge.status)) continue;
      judged.push({
        index,
        decision: pairVerdictOf(
          {
            completed: judge.status === 'completed',
            report: judge.status === 'completed' ? reportOf(judge.result) : '',
          },
          judge.failure == null
            ? null
            : `The judge ended ${judge.status}: ${judge.failure.message}.`,
          proposedFirst,
        ),
      });
      continue;
    }
    const [base, proposed] = await Promise.all(
      [baseReplayId, proposedReplayId].map((id) =>
        trainer.tasks.get(id, owner),
      ),
    );
    if (!isFinished(base!.status) || !isFinished(proposed!.status)) continue;
    const stopped = [base!, proposed!].find(
      (task) => task.status !== 'completed' && task.status !== 'failed',
    );
    if (stopped !== undefined) {
      judged.push({
        index,
        decision: {
          verdict: 'not_compared',
          reason: `A replay ended ${stopped.status}.`,
        },
      });
      continue;
    }
    const past = await pastOf(trainer, comparison.pastConversationId);
    if (past === undefined) {
      judged.push({
        index,
        decision: { verdict: 'not_compared', reason: PAST_DELETED },
      });
      continue;
    }
    const runText = async (replay: Task) => ({
      answer: await replayAnswer(trainer, replay),
      calls: JSON.stringify(
        await runsOf(trainer, replay.taskId, ctx.rootId, owner),
      ),
    });
    starts.push({
      index,
      prompt: pairBrief(
        {
          ...past,
          base: await runText(base!),
          proposed: await runText(proposed!),
        },
        proposedFirst,
      ),
    });
  }
  return { judged, starts };
}

/** A run's report document — the newest marked report since its start (design-notepad.md KD-4) — if it has one. */
export async function reportDocument(
  trainer: Pick<Trainer, 'documentRows'>,
  runId: string,
): Promise<string | undefined> {
  const report = await trainer.documentRows.latestReport(runId);
  return report === undefined
    ? undefined
    : (await trainer.documentRows.findInNotepad({ runId }, report.id))?.text;
}

/**
 * What the judge sees of a past task: its task, its report or else its short answer, and the user's re-asks;
 * `undefined` once its owner has deleted it.
 */
async function pastOf(
  trainer: Trainer,
  pastId: string,
): Promise<{ task: string; original: string; reAsks: string[] } | undefined> {
  const past = await trainer.sessions.get(pastId);
  if (past === undefined) return undefined;
  const task = await trainer.tasks.get(pastId, past.ownerId);
  return {
    task: await trainer.history.taskText(pastId),
    original:
      (await reportDocument(trainer, pastId)) ??
      (task.status === 'completed'
        ? reportOf(task.result)
        : (task.failure?.message ?? '')),
    reAsks:
      past.parentId === null
        ? []
        : await reAsksOf(trainer.history, past.parentId, pastId),
  };
}

/** A replay as the judge sees it: its report document, or the text of its failure. */
async function replayAnswer(
  trainer: Pick<Trainer, 'documentRows'>,
  replay: Task,
): Promise<string> {
  if (replay.status === 'failed')
    return `The run failed: ${replay.failure?.message ?? ''}`;
  return (
    (await reportDocument(trainer, replay.taskId)) ?? reportOf(replay.result)
  );
}
