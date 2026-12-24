import {
  AgentMessageKindSchema,
  type Assessment,
  SessionTaskStatusSchema,
  START_AGENT_TOOL,
  START_DEEP_AGENT_TOOL,
  type TestRunTest,
  type TestVerdict,
} from '@overture-os/contracts';
import { roundFailed, roundJudged } from './test-run-phase';
import type {
  AgentVersionRow,
  SessionTask,
  SessionTasksWrite,
  TrainingRow,
} from '@overture-os/db';
import {
  isFinished,
  type StepContext,
  type StepEffects,
  type StepResult,
} from '@overture-os/runtime';

import { agentOwner, type SessionHistory } from '../agent/agent-state';
import type { Trainer } from './trainer';
import { entriesOf, reportOf, startsTurn } from '../agent/step/deliver';
import { withPrelude } from '../agent/step/prelude';
import type { StepPrelude } from '../agent/step/step-common';
import { briefJson } from '../start/brief';
import {
  auditStartRefusal,
  resolveStart,
  type StartResolution,
} from '../start/resolve-start';
import { startChild } from '../tools/agents/start-child';
import {
  assessOne,
  judgeEndOf,
  NO_RESULT,
  ONE_ANSWER_FIELDS,
  testVerdict,
} from './assessment';
import { judgeStart, testBrief } from './judge';
import { runsOf } from './past-run';
import { selfLearningSettings } from './training-reads';
import { readRunProfile } from './run-profile';
import { type RunStatuses, withStoppedTestsReset } from './stopped-runs';
import { FIX_TASK, TEST_RUN_POOL_TASKS, testRunPoolWrite } from './pool';
import {
  lastAnswerText,
  reportDocument,
  trainingClosedPatch,
} from './trainer-step';

const FIRST_ROUND_TASK = 2;
const SUMMARY_TASK = 4;

const { completed, in_progress: inProgress } = SessionTaskStatusSchema.enum;

/** What the trainer of a test run does next (design-trainer-dialog.md). */
export type TestRunMove =
  | { readonly kind: 'model' }
  | {
      readonly kind: 'round';
      readonly round: number;
      /** A round the user asked for: it starts after the summary task is closed (KD-7). */
      readonly requested: boolean;
    }
  | { readonly kind: 'nothing_to_fix' }
  | { readonly kind: 'taken' };

/**
 * The hand-over between the model and code, by the six rules in their order: (1) taken — the code's end; (2) no
 * agent — the model; (3) a test of round k, k the number of the run's versions, unjudged or not started — round k
 * on version k; (4) one round judged with a failure and the fix task open — the model; (5) the fix task closed
 * without a version and the summary task open — the code's end; (6) otherwise the model. The fix task closed
 * while round 1 was still running is reopened by the step that judged round 1 last, so a closed fix task here is
 * always closed after it.
 */
export function testRunMove(state: {
  readonly takenAgentId: string | null;
  readonly agentId: string | null;
  readonly tests: readonly TestRunTest[];
  /** The run's versions, version 1 included. */
  readonly versions: number;
  readonly fixClosed: boolean;
  readonly summaryClosed: boolean;
}): TestRunMove {
  const { tests, versions, fixClosed, summaryClosed } = state;
  if (state.takenAgentId !== null) return { kind: 'taken' };
  if (state.agentId === null) return { kind: 'model' };
  if (!roundJudged(tests, versions))
    return {
      kind: 'round',
      round: versions,
      requested: versions > 1 && summaryClosed,
    };
  if (versions === 1 && roundFailed(tests, 1) && !fixClosed)
    return { kind: 'model' };
  if (versions === 1 && fixClosed && !summaryClosed)
    return { kind: 'nothing_to_fix' };
  return { kind: 'model' };
}

/** The test run's row, the versions it proposed by number, its pool and the move the rules decide, read before each model step. */
export async function nextTestRunMove(
  trainer: Trainer,
  ctx: StepContext,
): Promise<{
  readonly row: TrainingRow;
  readonly proposed: readonly AgentVersionRow[];
  readonly pool: readonly SessionTask[];
  readonly move: TestRunMove;
}> {
  const [row, proposed, pool] = await Promise.all([
    trainer.trainingRows.find(ctx.taskId),
    trainer.agentRows.trainingVersions(ctx.taskId),
    trainer.sessionTaskRows.list(ctx.taskId),
  ]);
  if (row === undefined)
    throw new Error(`Test run ${ctx.taskId} has no training row`);
  const closed = (number: number) =>
    pool.find((task) => task.number === number)?.status === completed;
  return {
    row,
    proposed,
    pool,
    move: testRunMove({
      takenAgentId: row.takenAgentId,
      agentId: row.agentId,
      tests: row.tests,
      versions: (row.baseVersionId === null ? 0 : 1) + proposed.length,
      fixClosed: closed(FIX_TASK),
      summaryClosed: closed(SUMMARY_TASK),
    }),
  };
}

/** The one test this step judged. */
interface Judged {
  readonly index: number;
  readonly assessment: Assessment;
  readonly verdict: TestVerdict;
  readonly reason: string;
}

/**
 * The tests with this step's verdicts: a refused start fails every test of the round not started yet, each
 * decided test gets its verdict in its empty place; a verdict once written stays.
 */
function withVerdicts(
  tests: readonly TestRunTest[],
  round: number,
  refusal: string | undefined,
  judged: readonly Judged[],
): TestRunTest[] {
  return tests.map((test, index) => {
    const slot = test.rounds[round - 1];
    if (slot === undefined && refusal !== undefined)
      return withRound(test, round, {
        runId: null,
        verdict: 'failed',
        reason: `The run could not start: ${refusal}.`,
        judgeRunId: null,
        assessment: NO_RESULT,
      });
    const decided = judged.find((each) => each.index === index);
    if (slot !== undefined && slot.verdict === null && decided !== undefined)
      return withRound(test, round, {
        ...slot,
        verdict: decided.verdict,
        reason: decided.reason,
        assessment: decided.assessment,
      });
    return test;
  });
}

/** The test with its slot of the round set. */
function withRound(
  test: TestRunTest,
  round: number,
  slot: TestRunTest['rounds'][number],
): TestRunTest {
  return { ...test, rounds: test.rounds.toSpliced(round - 1, 1, slot) };
}

/** How the user sees a round of the run: by the number of its fix, whatever the number of its version. */
const roundName = (round: number): string =>
  round === 1 ? 'the first version' : `fix ${round - 1}`;

/** The agent's active version against the run's versions, given by number in their order. */
function activeVersionNote(active: number, versions: readonly number[]) {
  const index = versions.indexOf(active);
  return `The agent's active version now is ${active}: ${index === -1 ? 'it was made outside this run' : roundName(index + 1)}.`;
}

/**
 * The judged round as data for the trainer's model: its totals, its cost and each test's verdict, cost and reason, then
 * the active version. `versions` — the numbers of the run's versions in order, `active` — of the agent's active one.
 * `costs` — the model spend of each test's run with the runs under it, in dollars, by test, and of its judges.
 */
function roundNote(
  round: number,
  versions: readonly number[],
  active: number,
  tests: readonly TestRunTest[],
  costs: { readonly tests: readonly number[]; readonly judges: number },
): string {
  const slots = tests.map((test) => test.rounds[round - 1]);
  const passed = slots.filter((slot) => slot?.verdict === 'passed').length;
  const total = costs.tests.reduce((sum, cost) => sum + cost, 0);
  return [
    `Round ${round}, ${roundName(round)}, on version ${versions[round - 1]} is judged: passed ${passed} of ${tests.length}.`,
    `Cost of the round: ${usd(total)}; of its judges: ${usd(costs.judges)}.`,
    ...slots.map(
      (slot, index) =>
        `Test ${index + 1}: ${slot?.verdict}, ${usd(costs.tests[index] ?? 0)} — ${slot?.reason ?? ''}`,
    ),
    activeVersionNote(active, versions),
  ].join('\n');
}

const usd = (dollars: number): string => `$${dollars.toFixed(4)}`;

/**
 * The model spend of each test's run of the round with the runs under it, by test, and of the round's judges with
 * the runs under them, from their profiles; a test with no run costs nothing.
 */
async function roundCosts(
  trainer: Trainer,
  ctx: StepContext,
  tests: readonly TestRunTest[],
  round: number,
): Promise<{ tests: number[]; judges: number }> {
  const tree = await trainer.tasks.listTree(ctx.rootId, agentOwner(ctx));
  const rows = {
    messages: trainer.messageRows,
    modelCalls: trainer.modelCallRows,
  };
  const costOf = async (runId: string | null | undefined): Promise<number> =>
    runId ? (await readRunProfile(rows, tree, runId)).costUsd : 0;
  const slots = tests.map((test) => test.rounds[round - 1]);
  const [judges, each] = await Promise.all([
    Promise.all(slots.map((slot) => costOf(slot?.judgeRunId))),
    Promise.all(slots.map((slot) => costOf(slot?.runId))),
  ]);
  return { tests: each, judges: judges.reduce((sum, cost) => sum + cost, 0) };
}

/**
 * The pool write of round k's own task: task 2 for round 1, task 3 for the automatic fix, and for a requested round
 * the task it adds — the one in progress above the pool, or else a new one after the last number (KD-7).
 */
function roundTaskWrite(
  move: Extract<TestRunMove, { kind: 'round' }>,
  pool: readonly SessionTask[],
  status: typeof completed | typeof inProgress,
): SessionTasksWrite {
  if (!move.requested)
    return testRunPoolWrite([
      [move.round === 1 ? FIRST_ROUND_TASK : FIX_TASK, status],
    ]);
  const added = pool.filter((task) => task.number > TEST_RUN_POOL_TASKS.length);
  const number =
    added.find((task) => task.status === inProgress)?.number ??
    Math.max(TEST_RUN_POOL_TASKS.length, ...added.map((task) => task.number)) +
      1;
  return testRunPoolWrite([], { number, round: move.round, status });
}

/**
 * The trainer's code step of a test run (design-test-run.md, KD-4, KD-5, Flow 3; design-trainer-dialog.md,
 * phases and turn handover), built as `runTrainerStep`.
 *
 * - `taken` → the trainer completes with the model's last answer, no model call.
 * - `nothing_to_fix` → task 3 gets its description, task 4 completed, the trainer completes with the model's
 *   last answer.
 * - Round k, before the commit: one start of version k under the agent's name, on the version's model or else
 *   the default chat model, checked by `resolveStart` on behalf of the starter for its tests not started; one
 *   decision on one finished run without a verdict — `completed` goes to the judge with the user's
 *   description or else the agent's, any other end fails the test with its outcome.
 * - In the commit: the tests read again, the runs started as children (`test:{n}:{k}`), a refused start failing
 *   its tests, the verdict written into its empty place, the whole list written back, the pool moved. The round's
 *   task is in progress until its last verdict. The last verdict of round 1 closes task 2 and either reopens task 3
 *   with a notice of the round or, with no failure, skips it; the last verdict of the automatic fix
 *   closes tasks 3 and 4; that of a requested round closes the task it added. A round judged whole hands the turn to
 *   the model, which sums the round up for the user and ends the trainer with that answer.
 *
 * A step that delivers a message of the user or a `retry` first resets every test of the round a stop cut off
 * (`withStoppedTestsReset`, trainer-continue KD-3): its run starts again in this step.
 *
 * A step lost before its commit is repeated from the start and starts or judges nothing twice.
 */
export async function runTestRunStep(
  trainer: Trainer,
  ctx: StepContext,
  { row, proposed, pool, move }: Awaited<ReturnType<typeof nextTestRunMove>>,
  view: SessionHistory,
  prelude: StepPrelude | undefined,
): Promise<StepResult> {
  const delivered = await entriesOf(trainer, ctx);

  if (move.kind !== 'round') {
    const report =
      move.kind === 'taken'
        ? await takenReport(trainer, row)
        : `${lastAnswerText(view)}\n\n${relayNote(ctx.taskId)}`;
    ctx.logger.info(
      move.kind === 'taken'
        ? 'test run ended: agent taken'
        : 'test run ended without a fix',
      { trainingId: row.id, takenAgentId: row.takenAgentId },
    );
    return withPrelude(
      trainer,
      ctx,
      {
        outcome: 'complete',
        result: { report, document: null },
        commit: async () => {
          await trainer.history.append(ctx.taskId, delivered);
          if (move.kind === 'nothing_to_fix')
            await trainer.sessionTaskRows.write(
              ctx.taskId,
              testRunPoolWrite([
                [FIX_TASK, completed, 'The trainer found nothing to fix.'],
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

  const { round, requested } = move;
  // A message of the chat that started this trainer is the user's request, as a user's own message is.
  const statuses =
    startsTurn(ctx.messages) ||
    ctx.messages.some(
      (message) => message.kind === AgentMessageKindSchema.enum.agent_message,
    )
      ? await runStatuses(trainer, ctx, row.tests, round)
      : new Map<string, never>();
  const current = {
    ...row,
    tests: withStoppedTestsReset(row.tests, round, statuses),
  };
  const restarted = current.tests.filter(
    (test, index) => test !== row.tests[index],
  ).length;
  const agent = await trainer.agentRows.findAny(row.agentId!);
  if (agent === undefined)
    throw new Error(`Test run ${row.id} has no agent ${row.agentId}`);
  const resolution = current.tests.some(
    (test) => test.rounds[round - 1] === undefined,
  )
    ? await roundStart(
        trainer,
        ctx,
        round === 1 ? row.baseVersionId! : proposed[round - 2]!.id,
        agent.name,
      )
    : undefined;
  const refusal =
    resolution?.kind === 'refused' ? resolution.reason : undefined;
  const { judged, starts } = await judgeNext(
    trainer,
    ctx,
    current,
    round,
    row.description || agent.description,
  );
  const judgeResolution =
    starts.length === 0 ? undefined : await judgeStart(trainer, ctx);
  if (judgeResolution?.kind === 'refused')
    for (const { index } of starts) {
      const reason = `The judge could not start: ${judgeResolution.reason}.`;
      judged.push({
        index,
        assessment: { kind: 'not_assessed', cause: 'start_refused', reason },
        verdict: 'unchecked',
        reason,
      });
    }

  const settled = withVerdicts(current.tests, round, refusal, judged);
  const done = roundJudged(settled, round);
  const failed = roundFailed(settled, 1);
  const first = round === 1;

  const commit = async (effects: StepEffects) => {
    await trainer.history.append(ctx.taskId, delivered);
    const fresh = (await trainer.trainingRows.find(row.id))!;
    const tests = withVerdicts(
      withStoppedTestsReset(fresh.tests, round, statuses),
      round,
      refusal,
      judged,
    );
    if (restarted > 0)
      ctx.logger.info('test run stopped tests restarted', {
        trainingId: row.id,
        round,
        restarted,
      });
    if (resolution?.kind === 'started') {
      for (const [index, test] of tests.entries()) {
        if (test.rounds[round - 1] !== undefined) continue;
        const runId = await startChild(
          { sessions: trainer.sessions, maxDepth: trainer.maxDepth },
          {
            effects,
            caller: trainer.caller,
            callId: `test:${index + 1}:${round}`,
          },
          {
            run: resolution.run,
            // A deep agent's task is a brief (start_deep_agent): the run view reads it back.
            prompt: briefJson({
              question: test.task,
              boundaries: '',
              result: '',
            }),
            description: `Test ${index + 1}`,
          },
        );
        ctx.logger.info('test run started', {
          trainingId: row.id,
          test: index + 1,
          round,
          requested,
          runId,
          model: resolution.run.model,
        });
        tests[index] = withRound(test, round, {
          runId,
          verdict: null,
          reason: null,
          judgeRunId: null,
          assessment: null,
        });
      }
    }
    if (resolution?.kind === 'refused')
      await auditStartRefusal(trainer.audit, resolution);
    if (judgeResolution?.kind === 'started')
      for (const { index, prompt } of starts) {
        const slot = tests[index]!.rounds[round - 1];
        if (slot === undefined || slot.judgeRunId !== null) continue;
        const judgeRunId = await startChild(
          { sessions: trainer.sessions, maxDepth: trainer.maxDepth },
          {
            effects,
            caller: trainer.caller,
            callId: `judge:${index + 1}:${round}`,
          },
          {
            run: judgeResolution.run,
            prompt,
            description: `Judge of test ${index + 1}`,
            answerFields: ONE_ANSWER_FIELDS,
          },
        );
        ctx.logger.info('test judge started', {
          trainingId: row.id,
          test: index + 1,
          round,
          judgeRunId,
          model: judgeResolution.run.model,
        });
        tests[index] = withRound(tests[index]!, round, {
          ...slot,
          judgeRunId,
        });
      }
    if (judgeResolution?.kind === 'refused')
      await auditStartRefusal(trainer.audit, judgeResolution);
    await trainer.trainingRows.writeTests(row.id, tests);
    for (const decided of judged)
      ctx.logger.info('test judged', {
        trainingId: row.id,
        test: decided.index + 1,
        round,
        assessment: decided.assessment.kind,
        quality:
          decided.assessment.kind === 'assessed'
            ? decided.assessment.quality
            : null,
        verdict: decided.verdict,
      });
    if (!done) {
      await trainer.sessionTaskRows.write(
        ctx.taskId,
        roundTaskWrite(move, pool, inProgress),
      );
      return;
    }
    ctx.logger.info('test run round judged', {
      trainingId: row.id,
      round,
      requested,
      passed: tests.filter(
        (test) => test.rounds[round - 1]?.verdict === 'passed',
      ).length,
      total: tests.length,
    });
    const note = roundNote(
      round,
      [1, ...proposed.map((version) => version.number)],
      agent.version,
      tests,
      await roundCosts(trainer, ctx, tests, round),
    );
    await trainer.history.append(ctx.taskId, [
      { kind: 'notice', content: { text: note } },
    ]);
    if (first && failed) {
      await trainer.sessionTaskRows.write(
        ctx.taskId,
        testRunPoolWrite([
          [FIRST_ROUND_TASK, completed],
          [FIX_TASK, inProgress],
        ]),
      );
      return;
    }
    await trainer.sessionTaskRows.write(
      ctx.taskId,
      requested
        ? roundTaskWrite(move, pool, completed)
        : testRunPoolWrite(
            first
              ? [
                  [FIRST_ROUND_TASK, completed],
                  [FIX_TASK, completed, 'Not needed: all tests passed.'],
                  [SUMMARY_TASK, completed],
                ]
              : [
                  [FIX_TASK, completed],
                  [SUMMARY_TASK, completed],
                ],
          ),
    );
  };

  return withPrelude(
    trainer,
    ctx,
    { outcome: done ? 'continue' : 'wait', commit },
    prelude,
  );
}

/** The statuses of the round's runs without a verdict, read for the reset of the tests a stop cut off (KD-3). */
async function runStatuses(
  trainer: Pick<Trainer, 'tasks'>,
  ctx: StepContext,
  tests: readonly TestRunTest[],
  round: number,
): Promise<RunStatuses> {
  const ids = tests.flatMap((test) => {
    const slot = test.rounds[round - 1];
    if (slot?.runId == null || slot.verdict !== null) return [];
    return slot.judgeRunId === null ? [slot.runId] : [slot.judgeRunId];
  });
  const runs = await Promise.all(
    ids.map((id) => trainer.tasks.get(id, agentOwner(ctx))),
  );
  return new Map(runs.map((run) => [run.taskId, run.status]));
}

/**
 * The start of the round's runs: the round's version under the agent's name, on the version's model or else the
 * default chat model, as a run already resolved on behalf of the starter.
 */
async function roundStart(
  trainer: Pick<Trainer, 'startDeps'>,
  ctx: StepContext,
  versionId: string,
  name: string,
): Promise<StartResolution> {
  const roundVersion = await trainer.startDeps.library.version(versionId);
  const model =
    roundVersion.content.model ??
    (await trainer.startDeps.access.defaultChatModel());
  if (model === null)
    return {
      kind: 'refused',
      reason: 'model_not_configured',
      model: null,
      denied: null,
    };
  return resolveStart(
    {
      ownerId: agentOwner(ctx),
      source: {
        kind: 'restart',
        run: { version: roundVersion, name, subagent: null, model },
      },
      callerModel: null,
    },
    trainer.startDeps,
  );
}

/** A judge to start on a completed run of the round: the test's index and the judge's task. */
interface JudgeStart {
  readonly index: number;
  readonly prompt: string;
}

/**
 * What this step does about the round's runs without a verdict: a run that ended other than `completed` fails its
 * test with no result and no judge; a completed run without a judge gets one started, with its description, test,
 * expected result, answer and tool calls in its task; a finished judge's assessment decides its test by the quality
 * threshold read at that moment.
 */
async function judgeNext(
  trainer: Trainer,
  ctx: StepContext,
  row: TrainingRow,
  round: number,
  description: string,
): Promise<{ judged: Judged[]; starts: JudgeStart[] }> {
  const judged: Judged[] = [];
  const starts: JudgeStart[] = [];
  const owner = agentOwner(ctx);
  let settings: ReturnType<typeof selfLearningSettings> | undefined;
  for (const [index, test] of row.tests.entries()) {
    const slot = test.rounds[round - 1];
    if (slot === undefined || slot.runId === null || slot.verdict !== null)
      continue;
    if (slot.judgeRunId !== null) {
      const judge = await trainer.tasks.get(slot.judgeRunId, owner);
      if (!isFinished(judge.status)) continue;
      const { end, failure } = judgeEndOf(judge);
      const assessment = assessOne(end, failure);
      // The threshold is read when a judge ends.
      settings ??= selfLearningSettings(trainer.settingsRows);
      judged.push({
        index,
        assessment,
        ...testVerdict(assessment, (await settings).qualityThreshold),
      });
      continue;
    }
    const run = await trainer.tasks.get(slot.runId, owner);
    if (!isFinished(run.status)) continue;
    if (run.status !== 'completed') {
      judged.push({
        index,
        assessment: NO_RESULT,
        verdict: 'failed',
        reason: `The run ended ${run.status}${run.failure == null ? '' : `: ${run.failure.message}`}.`,
      });
      continue;
    }
    starts.push({
      index,
      prompt: testBrief({
        description,
        task: test.task,
        expected: test.expected,
        answer:
          (await reportDocument(trainer, run.taskId)) ?? reportOf(run.result),
        calls: JSON.stringify(
          await runsOf(trainer, run.taskId, ctx.rootId, owner),
        ),
      }),
    });
  }
  return { judged, starts };
}

/** The report of a test run whose user took an existing agent: the chat starts it by its name (`start_trainer`). */
async function takenReport(
  trainer: Pick<Trainer, 'agentRows'>,
  row: TrainingRow,
): Promise<string> {
  const agent = await trainer.agentRows.findAny(row.takenAgentId!);
  if (agent === undefined)
    throw new Error(
      `Test run ${row.id} has no taken agent ${row.takenAgentId}`,
    );
  const tool =
    agent.kind === 'deep_agent' ? START_DEEP_AGENT_TOOL : START_AGENT_TOOL;
  return `The user took the existing agent "${agent.name}" (id ${agent.id}) instead of a new one. Start it now by this name with ${tool} on the user's original request in this conversation.`;
}

/**
 * The line a test run's report ends with while its agent exists: the chat passes the user's next request about the
 * agent to this trainer with `message_agent`, which revives it for the next round.
 */
export function relayNote(trainerId: string): string {
  return `The trainer (agent ${trainerId}) can fix, test again, change or activate this agent. Pass every request of the user about this agent to it word for word with message_agent to agent ${trainerId}, and do not do that work yourself: its answer arrives as a new report.`;
}
