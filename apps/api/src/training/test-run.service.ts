import { Injectable } from '@nestjs/common';
import {
  FIX_TASK,
  pinnedVersionIds,
  reportOf,
  roundName,
  testRunPoolWrite,
  runTasks,
  trainingStatus,
} from '@overture-os/agents';
import {
  SessionTaskStatusSchema,
  TaskStatusSchema,
  type TestRunPlan,
  type TestRunTest,
  type TestRunView,
  type TrainingActivated,
} from '@overture-os/contracts';
import {
  AgentsRepository,
  type AgentVersionRow,
  ConversationsRepository,
  ConversationTasksRepository,
  MessagesRepository,
  RuntimeModelCallsRepository,
  type RuntimeTaskRow,
  RuntimeTasksRepository,
  type TrainingRow,
  TrainingsRepository,
} from '@overture-os/db';
import { TaskControl } from '@overture-os/runtime';
import { isUuid } from '../common/is-uuid';
import type { AuthUser } from '../identity/auth-user';
import { LibraryService } from '../library/library.service';
import { contentOf, sum, versionTexts, viewNumbers } from './run-numbers';
import { fixSkipped, requestedRound, runPhase } from './test-run-rules';
import { type TrainingActor, TrainingService } from './training.service';
import { httpError } from '../common/api-error';

/** A test run its starter reads. */
interface FoundTestRun {
  readonly row: TrainingRow;
  readonly task: RuntimeTaskRow;
  readonly description: string;
}

/** The number of the pool's task «create the agent», which `create_agent` completes. */
const AGENT_TASK = 1;

/**
 * The test run's routes (design-test-run.md, KD-6; design-trainer-dialog.md) and its tools' writes: the
 * result and the activation only for the starter — anybody else, a training's id, a deleted conversation or one whose
 * project he does not see is 404 TRAINING_NOT_FOUND. The tools of a running trainer do not ask for the project. The
 * view's numbers are counted on read.
 */
@Injectable()
export class TestRunService {
  constructor(
    private readonly training: TrainingService,
    private readonly library: LibraryService,
    private readonly tasks: TaskControl,
    private readonly trainings: TrainingsRepository,
    private readonly taskRows: RuntimeTasksRepository,
    private readonly conversations: ConversationsRepository,
    private readonly agents: AgentsRepository,
    private readonly sessionTasks: ConversationTasksRepository,
    private readonly messages: MessagesRepository,
    private readonly modelCalls: RuntimeModelCallsRepository,
  ) {}

  /** GET /api/test-runs/:testRunId. 404 TRAINING_NOT_FOUND. */
  async view(actor: AuthUser, testRunId: string): Promise<TestRunView> {
    return (await this.viewOf(actor, await this.openTestRun(actor, testRunId)))
      .view;
  }

  /**
   * `list_versions`: every version of the run in order with the name the user knows it by, its models and servers, its round's
   * results and cost, and whether it is active or may be made active — the panel's rounds read with the starter's
   * rights now. An active version made outside the run is told as such: no version of the run may replace it.
   */
  async versionsForStarter(ownerId: string, testRunId: string) {
    const actor = await this.training.actorOf(ownerId);
    const { view, versions } = await this.viewOf(
      actor,
      await this.testRunOf(actor, testRunId),
    );
    const activeIsOfRun = view.rounds.some(
      (round) => round.version === view.activeVersion,
    );
    return {
      activeVersion: view.activeVersion,
      activeIsOfRun,
      versions: view.rounds.map((round, index) => {
        const content = contentOf(versions[index]!);
        return {
          name: roundName(index + 1),
          version: round.version,
          active: round.version === view.activeVersion,
          canActivate: round.canActivate && activeIsOfRun,
          model: content.model,
          servers: content.servers,
          subagents: content.subagents.map(({ name, model, servers }) => ({
            name,
            model,
            servers,
          })),
          passed: round.passed,
          total: round.total,
          costUsd: round.costUsd,
          errors: round.errors,
          toolCalls: round.toolCalls,
          hypothesis: round.hypothesis,
        };
      }),
    };
  }

  /** The run's view and its versions in order, version 1 first, read once for both callers. */
  private async viewOf(
    actor: Pick<TrainingActor, 'id' | 'trainOwn'>,
    { row, task, description }: FoundTestRun,
  ): Promise<{ view: TestRunView; versions: AgentVersionRow[] }> {
    const taskStatus = TaskStatusSchema.parse(task.status);
    const tree = await this.tasks.listTree(task.rootId, actor.id);
    const [pool, spent, agent, base, proposed, taken] = await Promise.all([
      this.sessionTasks.list(row.id),
      this.modelCalls.sumTasks(runTasks(tree, row.id)),
      row.agentId === null ? undefined : this.agents.findAny(row.agentId),
      row.baseVersionId === null
        ? undefined
        : this.agents.findVersion(row.baseVersionId),
      this.agents.trainingVersions(row.id),
      row.takenAgentId === null
        ? undefined
        : this.agents.findAny(row.takenAgentId),
    ]);
    const trainer = tree.find((member) => member.taskId === row.id);
    if (trainer === undefined) throw httpError('TRAINING_NOT_FOUND');
    const status = trainingStatus(taskStatus);
    const finished = status !== 'running';
    const live = agent !== undefined && agent.deletedAt === null;
    const phase = runPhase({
      row,
      status: taskStatus,
      pool,
      proposed: proposed.length,
    });
    const spentUsd = Number(spent);
    const versions = base === undefined ? [] : [base, ...proposed];
    const [skillRows, headers] = await Promise.all([
      this.agents.findVersions(pinnedVersionIds(versions.map(contentOf))),
      this.library.listVisible(actor.id),
    ]);
    const reader = { trainingId: row.id, ownerId: actor.id, headers };

    const tests = await Promise.all(
      row.tests.map(async (test) => ({
        task: test.task,
        expected: test.expected,
        rounds: await Promise.all(
          test.rounds.map(async (slot) => ({
            conversationId: live ? slot.runId : null,
            verdict: slot.verdict ?? (finished ? 'unchecked' : null),
            reason: slot.reason,
            assessment: slot.assessment,
            ...(slot.runId === null
              ? sum([])
              : await viewNumbers(
                  { messages: this.messages, modelCalls: this.modelCalls },
                  tree,
                  slot.runId,
                )),
          })),
        ),
      })),
    );
    const skipped = fixSkipped({
      tests: row.tests,
      proposed: proposed.length,
      fixClosed:
        pool.find((task) => task.number === FIX_TASK)?.status === 'completed',
    });

    const view: TestRunView = {
      id: row.id,
      description,
      startedAt: trainer.createdAt.toISOString(),
      status,
      failureReason:
        status === 'failed' ? (trainer.failure?.reason ?? null) : null,
      cappedAt: row.cappedAt?.toISOString() ?? null,
      spentUsd,
      capUsd: row.capUsd,
      pool: pool.map(({ number, subject, status: poolStatus }) => ({
        number,
        subject,
        status: poolStatus,
        skipped: number === FIX_TASK && skipped === 'not_needed',
      })),
      phase,
      plan: row.plan,
      taken: taken === undefined ? null : { id: taken.id, name: taken.name },
      agent:
        agent === undefined || base === undefined
          ? null
          : {
              id: agent.id,
              name: agent.name,
              description: agent.description,
              deleted: !live,
              // The agent as it is: its active version when that is one of the run's (kept after a delete).
              content: contentOf(
                versions.find((version) => version.id === agent.versionId) ??
                  base,
              ),
            },
      tests,
      rounds: versions.map((version, index) => {
        const results = tests.flatMap((test) => {
          const result = test.rounds[index];
          return result === undefined ? [] : [result];
        });
        return {
          versionId: version.id,
          version: version.number,
          fix: index,
          passed: results.filter((result) => result.verdict === 'passed')
            .length,
          total: tests.length,
          ...sum(results),
          hypothesis: index === 0 ? null : version.hypothesis,
          // The skill a round changes is compared with the version the previous round pinned.
          texts: versionTexts(
            version,
            versions[index - 1] ?? null,
            skillRows,
            reader,
          ),
          requested: index > 0 && requestedRound(pool, index + 1),
          // Offered over a version made outside the run too: `activate` refuses then and says why.
          canActivate:
            index > 0 &&
            live &&
            phase !== 'working' &&
            agent.versionId !== version.id &&
            actor.trainOwn,
        };
      }),
      fixSkipped: skipped,
      fixExplanation:
        skipped === 'nothing_to_fix' && taskStatus === 'completed'
          ? reportOf(trainer.result) || null
          : null,
      activatedAt: row.activatedAt?.toISOString() ?? null,
      activeVersion: live ? agent.version : null,
      canDelete: finished && live,
    };
    return { view, versions };
  }

  /** POST /api/test-runs/:testRunId/activate with the version's number. 404 TRAINING_NOT_FOUND, then `activateVersion`. */
  async activate(
    actor: TrainingActor,
    testRunId: string,
    number: number,
  ): Promise<TrainingActivated> {
    return this.activateVersion(
      actor,
      await this.openTestRun(actor, testRunId),
      number,
    );
  }

  /**
   * Makes the run's version `number` active. 404 RECORD_NOT_FOUND, 403 TRAINING_FORBIDDEN, 409 TRAINING_NOT_ACTIVATABLE — the
   * working phase, a version not of this run or already active —, 409 TRAINING_BASE_CHANGED — the active version is not
   * of this run —, 409 TRAINING_SKILL_UNAVAILABLE.
   */
  private async activateVersion(
    actor: TrainingActor,
    { row, task }: FoundTestRun,
    number: number,
  ): Promise<TrainingActivated> {
    if (row.agentId === null || row.baseVersionId === null)
      throw httpError('RECORD_NOT_FOUND');
    const target = await this.library.trainingTarget(actor, row.agentId);
    // The starter is the author: the right is trainOwn alone, as canActivate of the view.
    if (!actor.trainOwn) throw httpError('TRAINING_FORBIDDEN');
    const [base, proposed, pool] = await Promise.all([
      this.agents.findVersion(row.baseVersionId),
      this.agents.trainingVersions(row.id),
      this.sessionTasks.list(row.id),
    ]);
    if (base === undefined)
      throw new Error(`Version 1 of test run ${row.id} is missing`);
    const versions = [base, ...proposed];
    const version = versions.find((candidate) => candidate.number === number);
    const phase = runPhase({
      row,
      status: TaskStatusSchema.parse(task.status),
      pool,
      proposed: proposed.length,
    });
    if (
      phase === 'working' ||
      version === undefined ||
      version.id === target.activeVersion.id
    )
      throw httpError('TRAINING_NOT_ACTIVATABLE');
    const active = versions.find(
      (candidate) => candidate.id === target.activeVersion.id,
    );
    if (active === undefined) throw httpError('TRAINING_BASE_CHANGED');
    return this.training.activateFor(actor, target, {
      trainingId: row.id,
      version,
      expectedNumber: active.number,
      // The run's latest activation, at every one.
      mark: (at) =>
        this.trainings.update(row.id, {
          activatedAt: at,
          activatedBy: actor.id,
        }),
    });
  }

  // ---------- The test run's tools: rows written in the step's commit ----------

  /** `activate_version`: the starter's activation of the run's version `number`, with his rights read now. */
  async activateForStarter(
    ownerId: string,
    testRunId: string,
    number: number,
  ): Promise<TrainingActivated> {
    const actor = await this.training.actorOf(ownerId);
    return this.activateVersion(
      actor,
      await this.testRunOf(actor, testRunId),
      number,
    );
  }

  /** The trainer's test run. */
  async toolRow(trainerId: string): Promise<TrainingRow> {
    const row = await this.trainings.find(trainerId);
    if (row === undefined)
      throw new Error(`Test run ${trainerId} has no training row`);
    return row;
  }

  /** `offer_agent`: the user took the offered agent. */
  take(testRunId: string, agentId: string): Promise<void> {
    return this.trainings.take(testRunId, agentId);
  }

  /** `propose_plan`: writes the confirmed plan and the tests it names. */
  setPlan(
    testRunId: string,
    plan: TestRunPlan,
    tests: TestRunTest[],
  ): Promise<void> {
    return this.trainings.setPlan(testRunId, plan, tests);
  }

  /**
   * `create_agent`: binds the saved record to the test run as its agent with version 1 and completes the pool's
   * task «create the agent». Returns the agent's id.
   */
  async adoptAgent(created: {
    readonly testRunId: string;
    readonly recordId: string;
  }): Promise<string> {
    const agent = await this.agents.findAny(created.recordId);
    if (
      agent === undefined ||
      !(await this.trainings.setAgent(created.testRunId, {
        agentId: agent.id,
        baseVersionId: agent.versionId,
      }))
    )
      throw new Error(
        `Test run ${created.testRunId} could not take its new agent ${created.recordId}`,
      );
    await this.sessionTasks.write(
      created.testRunId,
      testRunPoolWrite([[AGENT_TASK, SessionTaskStatusSchema.enum.completed]]),
    );
    return agent.id;
  }

  /** {@link testRunOf} for a route: also 404 TRAINING_NOT_FOUND when its conversation is closed to the starter. */
  private async openTestRun(
    actor: Pick<AuthUser, 'id'>,
    testRunId: string,
  ): Promise<FoundTestRun> {
    const found = await this.testRunOf(actor, testRunId);
    if (
      (await this.conversations.root(found.task.rootId, actor.id)) === undefined
    )
      throw httpError('TRAINING_NOT_FOUND');
    return found;
  }

  /** The test run its starter reads; another's, a training, a missing one or a deleted conversation — 404 TRAINING_NOT_FOUND. */
  private async testRunOf(
    actor: Pick<AuthUser, 'id'>,
    testRunId: string,
  ): Promise<FoundTestRun> {
    // The task first: a finished one seen here means its last commit is in the row read after it.
    const task = isUuid(testRunId)
      ? await this.taskRows.find(testRunId)
      : undefined;
    const row =
      task === undefined ? undefined : await this.trainings.find(testRunId);
    if (
      row === undefined ||
      row.description === null ||
      task === undefined ||
      task.deletedAt !== null ||
      task.ownerId !== actor.id
    )
      throw httpError('TRAINING_NOT_FOUND');
    return { row, task, description: row.description };
  }
}
