import {
  ASSESSED_TASKS_MIN,
  SessionTaskStatusSchema,
  trainerRunDescription,
  type Assessment,
  type Attempt,
  type AttemptPair,
  type BaseReplay,
  type Hypothesis,
  type RoundEnd,
  type VersionedAttempt,
} from '@overture-os/contracts';
import type {
  AgentTrainingRow,
  AgentVersionRow,
  SessionPatch,
  SessionTask,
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

import {
  entriesOf,
  reportOf,
  startsTurn,
  withPrelude,
  type SessionHistory,
  type StepPrelude,
} from '../agent';
import { agentOwner, type NewHistoryEntry, type RunStart } from '../session';
import { auditStartRefusal, resolveStart, type StartRefusal } from '../start';
import { startChild, type StartChildRequest } from '../tools';

import {
  assessOne,
  assessPair,
  judgeEndOf,
  NO_RESULT,
  ONE_ANSWER_FIELDS,
  TWO_ANSWER_FIELDS,
} from './assessment';
import { attemptOutcome } from './attempt-outcome';
import {
  answerBrief,
  attemptFirstOf,
  judgeStart,
  pairBrief,
  type PastTask,
  type RunText,
} from './judge';
import { selfLearningSettings } from './mark';
import { runsOf } from './past-run';
import {
  attemptTaskNumbers,
  attemptTasks,
  lastPhase,
  poolWrite,
  REVIEW_TASK,
  type PoolStatus,
} from './pool';
import { roundStandings } from './recommendations';
import {
  openAttemptOf,
  proposalClosed,
  roundSpend,
  type RoundSpend,
} from './round-move';
import { enoughTasks, nextAttempt } from './round-rules';
import { readRunProfile } from './run-profile';
import {
  withStoppedBaseReset,
  withStoppedPairsReset,
  type RunStatuses,
} from './stopped-runs';
import type { Trainer } from './trainer';
import { reAsksOf } from './training-reads';

/** Why a past task its owner deleted, or one of a project the starter does not see, leaves the round. */
const PAST_UNAVAILABLE = 'The past task is not available.';

/** The pool's task of the base's replays, closed by code when they end. */
const REPLAY_BASE_TASK = 2;

const { completed, in_progress: inProgress } = SessionTaskStatusSchema.enum;

/** A training or a test run ended: the trainer's session closed with its turn counter reset. */
export function trainingClosedPatch(): SessionPatch {
  return { turns: 0, closed: true };
}

/**
 * The text of the model's last answer with text. The answer that carries a closing call often holds only that call,
 * its explanation written in the answer before it.
 */
export function lastAnswerText(view: SessionHistory): string {
  const answer = view.entries.findLast(
    (entry) => entry.kind === 'model_answer' && entry.content.text !== '',
  );

  return answer?.kind === 'model_answer' ? answer.content.text : '';
}

/** A pair is decided once both its answers have their assessment. */
const decided = (pair: AttemptPair): boolean =>
  pair.base !== null && pair.attempt !== null;

/** A replay to start, or why it cannot start. */
type ReplayStart =
  | {
      readonly kind: 'start';
      readonly run: RunStart;
      readonly prompt: string;
      readonly description: string;
    }
  | { readonly kind: 'refused'; readonly refusal: StartRefusal }
  | { readonly kind: 'unavailable' };

/** A child this step starts in its commit, and the place of the list its id goes into. */
type Launch = StartChildRequest & {
  readonly callId: string;
  readonly place: 'base' | 'replay' | 'judge';
  readonly index: number;
};

/** What the step decided before its commit. */
interface Plan {
  readonly baseReplays: BaseReplay[];
  readonly attempts: Attempt[];
  readonly roundEnds: (RoundEnd | null)[];
  readonly launches: Launch[];
  readonly refusals: StartRefusal[];
  readonly entries: NewHistoryEntry[];
  readonly pool: SessionTasksWrite;
  readonly outcome: 'wait' | 'continue' | 'complete';
  readonly report: string;
  readonly log: Record<string, unknown>;
}

/** What every part of the step works with. */
interface StepInput {
  readonly trainer: Trainer;
  readonly ctx: StepContext;
  readonly training: AgentTrainingRow;
  readonly pool: readonly SessionTask[];
}

/**
 * The trainer's code step of a training round: no call of the trainer's model.
 *
 * - A step that delivers a `retry` first resets the runs a stop cut off: they start again in this step.
 * - The base: each task's replay on the base version starts as a child; a deleted past task or a refused start excludes
 *   the task with its reason, and no replay starts when too few tasks are left for a check. Once every replay has
 *   ended, attempt 1 opens if enough tasks are left for a check and the window's rest covers the base replays' spend,
 *   else the round ends `low_coverage` or `budget`.
 * - An open attempt the model closed without a version, or whose proposal reached the reserve, leaves the attempts and
 *   the round ends `nothing_to_improve` or `budget`.
 * - An attempt with a version: its replays start at the positions of the base replays; a judge starts on each pair
 *   whose replays both ended — blind, on one answer when the other gave no result, none when neither did; a finished
 *   judge's assessments are written. When the last pair is decided the outcome is written once, with the threshold and
 *   drop read then, and the next attempt opens or the round ends.
 * - The round's end, its summary task and its `notice` are written in one commit, and the trainer completes.
 *
 * Only this step writes the round's lists and steps of one task never overlap, so a step repeated after a lost commit
 * starts nothing twice and writes an assessment once. A step cut off by a stop or the cap leaves without writes.
 */
export async function runTrainerStep(
  trainer: Trainer,
  ctx: StepContext,
  row: TrainingRow,
  prelude: StepPrelude | undefined,
): Promise<StepResult> {
  const { agentId, baseVersionId } = row;
  if (agentId === null || baseVersionId === null) {
    throw new Error(`Training ${row.id} has no agent`);
  }

  const [pool, delivered] = await Promise.all([
    trainer.sessionTaskRows.list(ctx.taskId),
    entriesOf(trainer, ctx),
  ]);

  // A training's code step starts a turn only with a `retry`: a message of the user hands the turn to the model.
  const retried = startsTurn(ctx.messages);

  const training = retried
    ? await withRunsReset(trainer, ctx, { ...row, agentId, baseVersionId })
    : { ...row, agentId, baseVersionId };

  const input: StepInput = { trainer, ctx, training, pool };
  const open = openAttemptOf(training);

  const plan = await planStep(input, open);

  ctx.logger.info('trainer step', {
    trainingId: training.id,
    round: training.round,
    retried,
    started: plan.launches.length,
    refused: plan.refusals.length,
    outcome: plan.outcome,
    ...plan.log,
  });

  const commit = async (effects: StepEffects) => {
    await trainer.history.append(ctx.taskId, delivered);
    const baseReplays = [...plan.baseReplays];
    const attempts = [...plan.attempts];

    const openAt = attempts.findIndex(
      (attempt) => attempt.round === training.round && attempt.outcome === null,
    );

    for (const launch of plan.launches) {
      const { place, index, callId, ...request } = launch;

      const id = await startChild(
        { sessions: trainer.sessions, maxDepth: trainer.maxDepth },
        { effects, caller: trainer.caller, callId },
        request,
      );

      ctx.logger.info('training run started', {
        trainingId: training.id,
        round: training.round,
        place,
        task: index + 1,
        runId: id,
        model: request.run.model,
      });

      if (place === 'base') {
        baseReplays[index] = { ...baseReplays[index]!, replayId: id };
        continue;
      }

      const attempt = attempts[openAt]!;

      const pairs = attempt.pairs.toSpliced(index, 1, {
        ...attempt.pairs[index]!,
        ...(place === 'replay' ? { replayId: id } : { judgeRunId: id }),
      });

      attempts[openAt] = { ...attempt, pairs };
    }

    for (const refusal of plan.refusals) {
      await auditStartRefusal(trainer.audit, refusal);
    }

    await trainer.trainingRows.update(training.id, {
      baseReplays,
      attempts,
      roundEnds: plan.roundEnds,
    });

    await trainer.sessionTaskRows.write(ctx.taskId, plan.pool);

    if (plan.entries.length > 0) {
      await trainer.history.append(ctx.taskId, plan.entries);
    }
    if (plan.outcome === 'complete') {
      await trainer.conversationRows.update(ctx.taskId, trainingClosedPatch());
    }
  };

  return withPrelude(
    trainer,
    ctx,
    plan.outcome === 'complete'
      ? {
          outcome: 'complete',
          result: { report: plan.report, document: null },
          commit,
        }
      : { outcome: plan.outcome, commit },
    prelude,
  );
}

/**
 * The training with the runs a stop cut off reset: the base replays while the round has no attempt yet, else
 * the pairs of its open attempt. Their statuses are read here.
 */
async function withRunsReset(
  trainer: Trainer,
  ctx: StepContext,
  training: AgentTrainingRow,
): Promise<AgentTrainingRow> {
  const open = openAttemptOf(training);

  const ids = openRunIds(training, open);

  if (ids.length === 0) return training;

  const runs = await Promise.all(
    ids.map((id) => trainer.tasks.get(id, agentOwner(ctx))),
  );

  const statuses: RunStatuses = new Map(
    runs.map((run) => [run.taskId, run.status]),
  );

  if (open === undefined) {
    return {
      ...training,
      baseReplays: withStoppedBaseReset(training.baseReplays, statuses),
    };
  }

  return {
    ...training,
    attempts: training.attempts.map((attempt) =>
      attempt === open
        ? { ...open, pairs: withStoppedPairsReset(open.pairs, statuses) }
        : attempt,
    ),
  };
}

/**
 * A replay of a past task on a version, under the past run's name and description, on the version's model or else
 * the past run's, checked by `resolveStart` on behalf of the starter; a past task its owner deleted or
 * one of a project the starter does not see is not replayed.
 */
async function replayStart(
  input: StepInput,
  pastId: string,
  version: Awaited<ReturnType<Trainer['startDeps']['library']['version']>>,
): Promise<ReplayStart> {
  const { trainer, ctx, training } = input;

  const available = await trainer.conversationRows.pastTasks(training.agentId, {
    viewerId: agentOwner(ctx),
    limit: 1,
    conversationId: pastId,
  });

  if (available.length === 0) return { kind: 'unavailable' };

  const past = await trainer.sessions.get(pastId);
  if (past === undefined) throw new Error(`Past task ${pastId} has no session`);

  const resolved = await resolveStart(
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

  return resolved.kind === 'refused'
    ? { kind: 'refused', refusal: resolved }
    : {
        kind: 'start',
        run: resolved.run,
        prompt: await trainer.history.taskText(pastId),
        description: past.description,
      };
}

/** What the step does next: the base runs, the summary of a finished round, or the open attempt. */
async function planStep(
  input: StepInput,
  open: ReturnType<typeof openAttemptOf>,
): Promise<Plan> {
  if (open === undefined) return baseStep(input);
  if (open.versionId !== null) return attemptStep(input, open);

  return roundSummary(
    input,
    input.training.attempts,
    proposalClosed(input.pool, open) ? 'nothing_to_improve' : 'budget',
  );
}

/** The runs whose statuses decide what to reset: of the open attempt, else of the base of a round without attempts. */
function openRunIds(
  training: AgentTrainingRow,
  open: ReturnType<typeof openAttemptOf>,
): string[] {
  if (open !== undefined) {
    return open.pairs.flatMap((pair) =>
      decided(pair)
        ? []
        : [pair.replayId, pair.judgeRunId].filter((id) => id !== null),
    );
  }

  const roundHasAttempts = training.attempts.some(
    (attempt) => attempt.round === training.round,
  );

  if (roundHasAttempts) return [];

  return training.baseReplays.flatMap((replay) =>
    replay.replayId === null ? [] : [replay.replayId],
  );
}

/**
 * The base part of the round: the replays not started yet start, or their tasks leave the round with the reason; no
 * replay starts when the tasks left are too few for a check. Once every started replay has ended, attempt 1 opens or
 * the round ends `low_coverage` or `budget`.
 */
async function baseStep(input: StepInput): Promise<Plan> {
  const { trainer, ctx, training, pool } = input;
  const baseReplays = [...training.baseReplays];
  const launches: Launch[] = [];
  const refusals: StartRefusal[] = [];

  const pending = baseReplays.some(
    (replay) => replay.replayId === null && replay.excluded === null,
  );

  const version = pending
    ? await trainer.startDeps.library.version(training.baseVersionId)
    : undefined;

  for (const [index, replay] of baseReplays.entries()) {
    if (version === undefined) break;
    if (replay.replayId !== null || replay.excluded !== null) continue;

    const start = await replayStart(input, replay.pastConversationId, version);
    if (start.kind === 'unavailable') {
      baseReplays[index] = { ...replay, excluded: PAST_UNAVAILABLE };
    } else if (start.kind === 'refused') {
      refusals.push(start.refusal);

      baseReplays[index] = {
        ...replay,
        excluded: `The replay could not start: ${start.refusal.reason}.`,
      };
    } else {
      launches.push({
        ...start,
        callId: `base:${training.round}:${index + 1}`,
        place: 'base',
        index,
      });
    }
  }

  const running = await Promise.all(
    baseReplays.map(async (replay) =>
      replay.replayId === null
        ? false
        : !isFinished(
            (await trainer.tasks.get(replay.replayId, agentOwner(ctx))).status,
          ),
    ),
  );

  const log = {
    excluded: baseReplays.filter((replay) => replay.excluded !== null).length,
  };

  const usableTasks = baseReplays.length - log.excluded;
  const started = enoughTasks(usableTasks) ? launches : [];
  if (started.length > 0 || running.includes(true)) {
    return {
      baseReplays,
      attempts: training.attempts,
      roundEnds: training.roundEnds,
      launches: started,
      refusals,
      entries: [],
      pool: poolWrite(pool, { statuses: [[REPLAY_BASE_TASK, inProgress]] }),
      outcome: 'wait',
      report: '',
      log,
    };
  }

  const spend = await roundSpend(trainer, ctx, baseReplays);

  const next = nextAttempt({
    usableTasks,
    attempts: 0,
    attemptLimit: (await selfLearningSettings(trainer.settingsRows))
      .trainingAttempts,
    remainingUsd: training.capUsd - spend.spentUsd,
    lastAttemptUsd: null,
    baseReplaysUsd: spend.baseReplaysUsd,
  });

  const based = { ...input, training: { ...training, baseReplays } };
  if (next.kind === 'end') {
    return withLaunches(
      await roundSummary(based, training.attempts, next.reason, spend),
      refusals,
      log,
    );
  }

  return withLaunches(
    await openAttempt(based, training.attempts, spend.spentUsd),
    refusals,
    log,
  );
}

/** A plan with the refusals and log fields of the part of the step before it. */
function withLaunches(
  plan: Plan,
  refusals: readonly StartRefusal[],
  log: Record<string, unknown>,
): Plan {
  return {
    ...plan,
    refusals: [...refusals, ...plan.refusals],
    log: { ...log, ...plan.log },
  };
}

/** A pair's answers as the judge reads them: each replay's report and calls, `null` — no result. */
async function runText(
  input: StepInput,
  replay: Task,
): Promise<RunText | null> {
  const { trainer, ctx } = input;
  if (replay.status !== 'completed') return null;

  const answer =
    (await reportDocument(trainer, replay.taskId)) ?? reportOf(replay.result);

  if (answer.trim() === '') return null;

  return {
    answer,
    calls: JSON.stringify(
      await runsOf(trainer, replay.taskId, ctx.rootId, agentOwner(ctx)),
    ),
  };
}

/** Both answers of a pair not assessed for one reason. */
function notAssessed(
  pair: AttemptPair,
  cause: Extract<Assessment, { kind: 'not_assessed' }>['cause'],
  reason: string,
): AttemptPair {
  const none: Assessment = { kind: 'not_assessed', cause, reason };
  return { ...pair, base: none, attempt: none };
}

/** A version a replay starts on. */
type ReplayVersion = Awaited<
  ReturnType<Trainer['startDeps']['library']['version']>
>;

/** What the step does about one pair: the pair as the step leaves it, and the replay or judge to start or the refusal. */
interface PairDecision {
  readonly pair: AttemptPair;
  readonly launch?: Launch;
  readonly judge?: { readonly prompt: string; readonly one: boolean };
  readonly refusal?: StartRefusal;
}

/**
 * One pair of the open attempt: its replay starts, or the pair is refused; a finished judge's assessments are
 * written; once both replays have ended a judge is due — on one answer when the other gave no result, none when
 * neither did.
 */
async function decidePair(
  input: StepInput,
  at: {
    readonly open: VersionedAttempt;
    readonly index: number;
    /** The open attempt's version; read only when a pair needs its replay. */
    readonly version: ReplayVersion | undefined;
  },
): Promise<PairDecision> {
  const { trainer, ctx, training } = input;
  const { open, index, version } = at;
  const owner = agentOwner(ctx);
  const pair = open.pairs[index]!;
  const base = training.baseReplays[index]!;
  if (base.excluded !== null || decided(pair)) return { pair };
  if (pair.replayId === null) {
    if (version === undefined) return { pair };

    const start = await replayStart(input, base.pastConversationId, version);
    if (start.kind === 'start') {
      return {
        pair,
        launch: {
          ...start,
          callId: `replay:${training.round}:${open.number}:${index + 1}`,
          place: 'replay',
          index,
        },
      };
    }
    if (start.kind === 'unavailable') {
      return { pair: notAssessed(pair, 'start_refused', PAST_UNAVAILABLE) };
    }

    return {
      pair: notAssessed(
        pair,
        'start_refused',
        `The replay could not start: ${start.refusal.reason}.`,
      ),
      refusal: start.refusal,
    };
  }
  if (pair.judgeRunId !== null) {
    const judge = await trainer.tasks.get(pair.judgeRunId, owner);
    if (!isFinished(judge.status)) return { pair };

    const end = judgeEndOf(judge);
    if (pair.base === null && pair.attempt === null) {
      return {
        pair: {
          ...pair,
          ...assessPair(end, attemptFirstOf(base.pastConversationId)),
        },
      };
    }

    return {
      pair:
        pair.base === null
          ? { ...pair, base: assessOne(end) }
          : { ...pair, attempt: assessOne(end) },
    };
  }

  const [baseRun, attemptRun] = await Promise.all(
    [base.replayId!, pair.replayId].map((id) => trainer.tasks.get(id, owner)),
  );

  if (!isFinished(baseRun!.status) || !isFinished(attemptRun!.status)) {
    return { pair };
  }

  const [baseText, attemptText] = await Promise.all([
    runText(input, baseRun!),
    runText(input, attemptRun!),
  ]);

  if (baseText === null && attemptText === null) {
    return { pair: { ...pair, base: NO_RESULT, attempt: NO_RESULT } };
  }

  const past = await pastOf(trainer, base.pastConversationId, owner);
  // A past task gone while the attempt ran is recorded as a refused start, as one gone before it.
  if (past === undefined) {
    return { pair: notAssessed(pair, 'start_refused', PAST_UNAVAILABLE) };
  }
  if (baseText === null || attemptText === null) {
    return {
      pair: {
        ...pair,
        base: baseText === null ? NO_RESULT : null,
        attempt: attemptText === null ? NO_RESULT : null,
      },
      judge: { prompt: answerBrief(past, baseText ?? attemptText!), one: true },
    };
  }

  return {
    pair,
    judge: {
      prompt: pairBrief(
        past,
        baseText,
        attemptText,
        attemptFirstOf(base.pastConversationId),
      ),
      one: false,
    },
  };
}

/**
 * The attempt part of the round: its replays start, judges start on pairs whose replays have ended and finished
 * judges decide their pairs; once the last pair is decided the outcome is written and the round goes on or ends.
 */
async function attemptStep(
  input: StepInput,
  open: VersionedAttempt,
): Promise<Plan> {
  const { trainer, ctx, training, pool } = input;

  const needsReplay = open.pairs.some(
    (pair, index) =>
      training.baseReplays[index]!.excluded === null &&
      pair.replayId === null &&
      !decided(pair),
  );

  const version = needsReplay
    ? await trainer.startDeps.library.version(open.versionId)
    : undefined;

  const decisions: PairDecision[] = [];

  for (const index of open.pairs.keys()) {
    decisions.push(await decidePair(input, { open, index, version }));
  }

  const pairs = decisions.map((decision) => decision.pair);
  const launches = decisions.flatMap((decision) => decision.launch ?? []);
  const refusals = decisions.flatMap((decision) => decision.refusal ?? []);

  const judges = decisions.flatMap(({ judge }, index) =>
    judge === undefined ? [] : [{ index, ...judge }],
  );

  // A pair a finished judge decided in this step.
  const judged = pairs.filter(
    (pair, index) =>
      pair.judgeRunId !== null && !decided(open.pairs[index]!) && decided(pair),
  ).length;

  const resolution =
    judges.length === 0 ? undefined : await judgeStart(trainer, ctx);

  if (resolution?.kind === 'refused') {
    refusals.push(resolution);

    for (const { index } of judges) {
      pairs[index] = notAssessed(
        pairs[index]!,
        'start_refused',
        `The judge could not start: ${resolution.reason}.`,
      );
    }
  }
  if (resolution?.kind === 'started') {
    for (const { index, prompt, one } of judges) {
      launches.push({
        run: resolution.run,
        prompt,
        description: trainerRunDescription({
          kind: 'pairJudge',
          pair: index + 1,
          attempt: open.number,
        }),
        answerFields: one ? ONE_ANSWER_FIELDS : TWO_ANSWER_FIELDS,
        callId: `judge:${training.round}:${open.number}:${index + 1}`,
        place: 'judge',
        index,
      });
    }
  }

  const assessing = { ...open, pairs };

  const attempts = training.attempts.map((attempt) =>
    attempt === open ? assessing : attempt,
  );

  const [proposal, assessTask] = attemptTaskNumbers(pool, open.number);

  const log = {
    attempt: open.number,
    pairsAssessed: judged,
    pairsDecided: pairs.filter(decided).length,
  };

  const live = pairs.filter(
    (_, index) => training.baseReplays[index]!.excluded === null,
  );

  if (launches.length > 0 || !live.every(decided)) {
    return {
      baseReplays: training.baseReplays,
      attempts,
      roundEnds: training.roundEnds,
      launches,
      refusals,
      entries: [],
      pool: poolWrite(pool, {
        statuses: [
          // The review of past runs is part of the first proposal: it closes with it.
          ...(proposal === undefined
            ? []
            : [
                [REVIEW_TASK, completed] as const,
                [proposal, completed] as const,
              ]),
          ...(assessTask === undefined
            ? []
            : [[assessTask, inProgress] as const]),
        ],
      }),
      outcome: 'wait',
      report: '',
      log,
    };
  }

  // The last pair is decided: the outcome, written once, with the threshold and drop read now.
  const [spend, settings] = await Promise.all([
    roundSpend(trainer, ctx, training.baseReplays),
    selfLearningSettings(trainer.settingsRows),
  ]);

  const rows = {
    messages: trainer.messageRows,
    modelCalls: trainer.modelCallRows,
  };

  // A replay has no re-asks.
  const numbersOf = async (id: string | null) =>
    id === null
      ? null
      : { ...(await readRunProfile(rows, spend.tree, id)), reAsks: 0 };

  const sides = await Promise.all(
    pairs.flatMap((pair, index) => {
      const replay = training.baseReplays[index]!;
      if (replay.excluded !== null) return [];

      return [
        Promise.all([
          numbersOf(replay.replayId),
          numbersOf(pair.replayId),
        ]).then(([baseNumbers, attemptNumbers]) => ({
          base: { assessment: pair.base!, numbers: baseNumbers },
          attempt: { assessment: pair.attempt!, numbers: attemptNumbers },
        })),
      ];
    }),
  );

  const outcome = attemptOutcome({
    pairs: sides,
    threshold: settings.qualityThreshold,
    drop: settings.qualityDrop,
    costUsd: Math.max(0, spend.spentUsd - open.startSpentUsd),
  });

  const assessed = attempts.map((attempt) =>
    attempt === assessing ? { ...assessing, outcome } : attempt,
  );

  ctx.logger.info('training attempt assessed', {
    trainingId: training.id,
    round: training.round,
    attempt: open.number,
    passed: outcome.passed,
    failure: outcome.failure,
    quality: outcome.quality,
    baseQuality: outcome.baseQuality,
    assessed: outcome.assessed,
    tasks: outcome.tasks,
    costUsd: outcome.costUsd,
  });

  const next = nextAttempt({
    usableTasks: live.length,
    attempts: assessed.filter((attempt) => attempt.round === training.round)
      .length,
    attemptLimit: settings.trainingAttempts,
    remainingUsd: training.capUsd - spend.spentUsd,
    lastAttemptUsd: outcome.costUsd,
    baseReplaysUsd: spend.baseReplaysUsd,
  });

  const closing = [proposal, assessTask]
    .filter((number) => number !== undefined)
    .map((number) => [number, completed] as const);

  const after = { ...input, training: { ...training, attempts: assessed } };

  const plan =
    next.kind === 'end'
      ? await roundSummary(after, assessed, next.reason, spend, closing)
      : await openAttempt(after, assessed, spend.spentUsd, closing);

  return withLaunches(plan, refusals, log);
}

/** The lines of the round's assessed attempts for the model: each one's hypothesis and outcome. */
function attemptLines(
  attempts: readonly Attempt[],
  versions: ReadonlyMap<string, AgentVersionRow>,
): string[] {
  const line = (hypothesis: Hypothesis | null) =>
    hypothesis === null
      ? ''
      : ` Change: ${hypothesis.change}. Expected: ${hypothesis.expectedEffect}.`;

  return attempts.flatMap((attempt) => {
    if (attempt.outcome === null) return [];

    const { outcome } = attempt;
    const version = versions.get(attempt.versionId);

    const quality = (value: number | null) =>
      value === null ? 'none' : value.toFixed(2);

    return [
      `Attempt ${attempt.number} (version ${version?.number ?? '?'}): ${outcome.passed ? 'passed' : `failed (${outcome.failure})`}, quality ${quality(outcome.quality)} against the base's ${quality(outcome.baseQuality)}, assessed ${outcome.assessed} of ${outcome.tasks} tasks, cost $${outcome.costUsd.toFixed(4)}.${line(version?.hypothesis ?? null)}`,
    ];
  });
}

/** The training's versions by id: one read for every attempt's number and hypothesis. */
async function versionsOf(
  trainer: Pick<Trainer, 'agentRows'>,
  trainingId: string,
): Promise<Map<string, AgentVersionRow>> {
  const versions = await trainer.agentRows.trainingVersions(trainingId);
  return new Map(versions.map((version) => [version.id, version]));
}

/**
 * The next attempt of the round opens: its record with the spend so far and a pair per task, its two pool tasks after
 * the last, and a `notice` for the model with the base's tasks and the hypotheses and outcomes of the round's attempts.
 */
async function openAttempt(
  input: StepInput,
  attempts: readonly Attempt[],
  spentUsd: number,
  closing: readonly PoolStatus[] = [],
): Promise<Plan> {
  const { trainer, training, pool } = input;
  const round = attempts.filter((attempt) => attempt.round === training.round);
  const number = round.length + 1;
  const versions = await versionsOf(trainer, training.id);

  const tasks = training.baseReplays.map((replay, index) =>
    replay.excluded === null
      ? `Task ${index + 1}: past task ${replay.pastConversationId}, base replay ${replay.replayId}.`
      : `Task ${index + 1}: past task ${replay.pastConversationId}, left out: ${replay.excluded}`,
  );

  const text = [
    `Attempt ${number} of round ${training.round} is open. Propose its version with propose_version and your hypothesis, on the base or with from on an assessed attempt of this round, or mark your proposal task completed without a version when nothing is worth trying.`,
    ...tasks,
    ...attemptLines(round, versions),
  ].join('\n');

  return {
    baseReplays: training.baseReplays,
    attempts: [
      ...attempts,
      {
        round: training.round,
        number,
        versionId: null,
        startSpentUsd: spentUsd,
        pairs: training.baseReplays.map(() => ({
          replayId: null,
          judgeRunId: null,
          base: null,
          attempt: null,
        })),
        outcome: null,
        activatedAt: null,
      },
    ],
    roundEnds: training.roundEnds,
    launches: [],
    refusals: [],
    entries: [{ kind: 'notice', content: { text } }],
    pool: poolWrite(pool, {
      statuses: [[REPLAY_BASE_TASK, completed], ...closing],
      added: attemptTasks(number, lastPhase(pool)),
    }),
    outcome: 'continue',
    report: '',
    log: { decision: 'attempt', attempt: number },
  };
}

/**
 * The round's end in one commit: the round's attempt without a version leaves the attempts with its pool tasks, the
 * end is written, every open phase of the pool is completed, the summary too, and a `notice` carries the text for the model and
 * `trainingRound` for the feed, `null` when the trainer found nothing to improve before any assessed attempt; the
 * trainer completes with the text.
 */
async function roundSummary(
  input: StepInput,
  attempts: readonly Attempt[],
  reason: Exclude<RoundEnd, 'stopped'>,
  known?: RoundSpend,
  closing: readonly PoolStatus[] = [],
): Promise<Plan> {
  const { trainer, ctx, training, pool } = input;

  const dropped = attempts.find(
    (attempt) =>
      attempt.round === training.round &&
      attempt.outcome === null &&
      attempt.versionId === null,
  );

  const kept = attempts.filter((attempt) => attempt !== dropped);

  const [spend, versions, base] = await Promise.all([
    known ?? roundSpend(trainer, ctx, training.baseReplays),
    versionsOf(trainer, training.id),
    trainer.agentRows.findVersion(training.baseVersionId),
  ]);

  if (base === undefined) {
    throw new Error(`Base version of training ${training.id} is missing`);
  }

  const roundEnds = training.roundEnds.toSpliced(training.round - 1, 1, reason);

  const { attempts: round, trainingRound: assessed } = roundStandings({
    training: { ...training, attempts: kept, roundEnds },
    round: training.round,
    versions: [...versions.values()],
    status: 'running',
    spentUsd: spend.spentUsd,
  });

  const trainingRound =
    assessed === null && reason === 'nothing_to_improve'
      ? null
      : {
          ...(assessed ?? { attempts: 0, recommended: [] }),
          baseVersion: base.number,
          roundEnd: reason,
        };

  const recommended =
    trainingRound === null || trainingRound.recommended.length === 0
      ? 'No attempt is recommended.'
      : `Recommended: ${trainingRound.recommended.map((each) => `version ${each.version} (${each.as.join(', ')})`).join('; ')}.`;

  const text = [
    `Round ${training.round} ended: ${ROUND_END_TEXT[reason]}. ${recommended}`,
    ...attemptLines(
      round.map(({ attempt }) => attempt),
      versions,
    ),
  ].join('\n');

  const deleted =
    dropped === undefined ? [] : attemptTaskNumbers(pool, dropped.number);

  // Every phase is completed at the round's end, the summary too.
  const open = pool
    .filter(
      (task) => task.status !== completed && !deleted.includes(task.number),
    )
    .map((task) => [task.number, completed] as const);

  ctx.logger.info('training round ended', {
    trainingId: training.id,
    round: training.round,
    reason,
    attempts: round.length,
    recommended: trainingRound?.recommended.length ?? 0,
    droppedAttempt: dropped?.number ?? null,
  });

  return {
    baseReplays: training.baseReplays,
    attempts: kept,
    roundEnds,
    launches: [],
    refusals: [],
    entries: [{ kind: 'notice', content: { text, trainingRound } }],
    pool: poolWrite(pool, {
      statuses: [...closing, ...open],
      deleted,
    }),
    outcome: 'complete',
    report: text,
    log: { decision: 'end', reason },
  };
}

const ROUND_END_TEXT: Record<Exclude<RoundEnd, 'stopped'>, string> = {
  attempt_limit: 'the limit of attempts is reached',
  nothing_to_improve: 'the trainer proposed no further version',
  budget: "the window's rest does not cover another attempt",
  low_coverage: `fewer than ${ASSESSED_TASKS_MIN} past tasks could be replayed`,
};

/** A run's report document — the newest marked report since its start — if it has one. */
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
 * `undefined` once its owner has deleted it or its project is closed to the starter.
 */
async function pastOf(
  trainer: Trainer,
  pastId: string,
  starterId: string,
): Promise<PastTask | undefined> {
  const available = await trainer.trainingRows.availablePastTasks(
    [pastId],
    starterId,
  );

  if (available.length === 0) return undefined;

  const past = await trainer.sessions.get(pastId);
  if (past === undefined) throw new Error(`Past task ${pastId} has no session`);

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
