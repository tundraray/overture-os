import { LOGGER, type Logger } from '@overture-os/common';
import { HttpException, Inject, Injectable } from '@nestjs/common';
import {
  openSpendWindow,
  pairSolved,
  pinnedVersionIds,
  readRunProfile,
  roundStandings,
  trainingIdOf,
  taskQuestion,
  TrainingOperations,
  trainingStatus,
} from '@overture-os/agents';
import {
  type ConversationTraining,
  type HistoryEntry,
  RunNumbersSchema,
  type StartTrainingBody,
  type TaskStatus,
  TaskStatusSchema,
  type TestRunSummary,
  type TrainerClosedReason,
  type TrainingActivated,
  type TrainingStarted,
  type TrainingState,
  type TrainingView,
} from '@overture-os/contracts';
import {
  type AgentTrainingRow,
  type AgentVersionRow,
  AgentsRepository,
  ConversationsRepository,
  ConversationTasksRepository,
  Db,
  MessagesRepository,
  RuntimeModelCallsRepository,
  type RuntimeTaskRow,
  RuntimeTasksRepository,
  type TrainingRow,
  TrainingsRepository,
} from '@overture-os/db';
import { TaskControl } from '@overture-os/runtime';
import { AuditLog } from '../audit/audit-log';
import { isUuid } from '../common/is-uuid';
import type { AuthUser } from '../identity/auth-user';
import {
  type UserRights,
  IdentityDirectory,
} from '../identity/identity-directory';
import { AUDIT_OBJECT_TYPE } from '../library/records/library-records';
import { LibraryService } from '../library/library.service';
import type { LibraryActor, TrainingTarget } from '../library/library.types';
import { SettingsService } from '../settings/settings.service';
import { contentOf, versionTexts } from './run-numbers';
import { testRunSummary } from './test-run-summary';
import {
  activatableAttempt,
  canTrain,
  pinActivation,
  trainerClosedReason,
  trainingOf,
} from './training-rules';
import { testRunRunning } from './training.errors';
import { TEXTS } from '../i18n/texts';
import { errorCodeOf, httpError, httpErrorWith } from '../common/api-error';

/** Who acts on a training: the user of a request, or a trainer's starter read by his id. */
/** Who trains or activates: the library's actor with the training rights read for the request or the step. */
export type TrainingActor = LibraryActor & UserRights;

/** What reaches a trainer's root: a message or a retry of its failed turn. */
type TrainerDelivery = 'message' | 'retry';

/**
 * The training routes (self-learning design-training.md, KD-7, KD-8, Flow 1, Flow 4): every route first finds
 * the agent for the actor (`LibraryService.trainingTarget`) and asks `canTrain`; the state answers without the
 * right too, with nothing about a training in it. The view and the recommendations are computed on read.
 */
@Injectable()
export class TrainingService {
  private readonly logger: Logger;

  constructor(
    private readonly db: Db,
    private readonly library: LibraryService,
    private readonly settings: SettingsService,
    private readonly identity: IdentityDirectory,
    private readonly auditLog: AuditLog,
    private readonly operations: TrainingOperations,
    private readonly tasks: TaskControl,
    private readonly trainings: TrainingsRepository,
    private readonly taskRows: RuntimeTasksRepository,
    private readonly agents: AgentsRepository,
    private readonly sessionTasks: ConversationTasksRepository,
    private readonly messages: MessagesRepository,
    private readonly modelCalls: RuntimeModelCallsRepository,
    private readonly conversations: ConversationsRepository,
    @Inject(LOGGER) logger: Logger,
  ) {
    this.logger = logger.child({ service: 'training' });
  }

  /** GET /api/library/:id/training. 404 RECORD_NOT_FOUND. */
  async state(actor: AuthUser, recordId: string): Promise<TrainingState> {
    const target = await this.library.trainingTarget(actor, recordId);
    const { trainingCapUsd: capUsd, trainingAttempts: attemptLimit } =
      await this.selfLearningSettings();
    if (!canTrain(actor, target))
      return {
        canTrain: false,
        selfLearning: target.selfLearning,
        capUsd,
        attemptLimit,
        running: null,
        lastFinished: null,
      };
    const [unfinished, last] = await Promise.all([
      this.trainings.unfinishedOf(target.agentId),
      this.trainings.latestFinished(target.agentId),
    ]);
    const running = unfinished.find((row) => row.description === null);
    return {
      canTrain: true,
      selfLearning: target.selfLearning,
      capUsd,
      attemptLimit,
      running:
        running === undefined ? null : await this.runningOf(running, actor.id),
      lastFinished:
        last === undefined ? null : await this.finishedOf(last, actor.id),
    };
  }

  /** POST /api/library/:id/training (Flow 1). 404, 403, 409 TEST_RUN_RUNNING, SELF_LEARNING_OFF, TRAINING_RUNNING, TRAINING_NO_PAST_TASKS, START_REFUSED. */
  async start(
    actor: AuthUser,
    recordId: string,
    body: StartTrainingBody,
  ): Promise<TrainingStarted> {
    const { target } = await this.startableTarget(actor, recordId);
    const { trainingCapUsd, trainingPastTasks } =
      await this.selfLearningSettings();
    const goal = body.goal ?? null;
    const texts = TEXTS[body.language].training;
    const result = await this.operations.start({
      ownerId: actor.id,
      agentId: target.agentId,
      title: texts.title(target.name),
      firstMessage: texts.firstMessage(
        target.name,
        target.activeVersion.number,
        goal,
      ),
      baseVersion: target.activeVersion,
      goal,
      capUsd: trainingCapUsd,
      pastTasks: trainingPastTasks,
    });
    switch (result.kind) {
      case 'started':
        return { trainingId: result.trainingId };
      case 'running':
        throw httpError('TRAINING_RUNNING');
      case 'no_past_tasks':
        throw httpError('TRAINING_NO_PAST_TASKS');
      case 'refused':
        throw httpError('START_REFUSED', result.reason);
    }
  }

  /** GET /api/library/:id/training/:trainingId, for its starter only (FR-15). 404, 403, 404 TRAINING_NOT_FOUND. */
  async view(
    actor: AuthUser,
    recordId: string,
    trainingId: string,
  ): Promise<TrainingView> {
    const target = await this.allowedTarget(actor, recordId);
    // The tree and the training row from one snapshot: a trainer step commits the runs it starts with the row
    // that names them, and the cap's stop with its mark, so every run the row names is in the tree and a root
    // stopped by the cap comes with its mark.
    const { tree, training, ownerId } = await this.db.snapshot(async () => ({
      tree: isUuid(trainingId)
        ? await this.tasks.listTree(trainingId, actor.id)
        : [],
      ...(await this.trainingOf(target, trainingId)),
    }));
    if (ownerId !== actor.id) throw httpError('TRAINING_NOT_FOUND');
    const root = tree.find((task) => task.taskId === training.id);
    if (root === undefined) throw httpError('TRAINING_NOT_FOUND');
    const status = trainingStatus(root.status);
    // A past task's text never comes from a deleted one.
    const livePast = await this.livePastTasks(training);
    const [base, versions, pool, startedBy, spent, texts, settings] =
      await Promise.all([
        this.agents.findVersion(training.baseVersionId),
        this.agents.trainingVersions(training.id),
        this.sessionTasks.list(training.id),
        this.nameOf(ownerId),
        this.modelCalls.sumTree(training.id),
        this.messages.taskTexts(livePast),
        this.selfLearningSettings(),
      ]);
    if (base === undefined)
      throw new Error(`Base version of training ${training.id} is missing`);
    const [skillRows, headers] = await Promise.all([
      this.agents.findVersions(
        pinnedVersionIds([base, ...versions].map(contentOf)),
      ),
      this.library.listVisible(actor.id),
    ]);
    const reader = { trainingId: training.id, ownerId: actor.id, headers };
    const spentUsd = Number(spent);
    const replay = async (replayId: string | null) =>
      replayId === null
        ? null
        : {
            conversationId: replayId,
            // A replay has no re-asks.
            ...RunNumbersSchema.parse({
              ...(await readRunProfile(
                { messages: this.messages, modelCalls: this.modelCalls },
                tree,
                replayId,
              )),
              reAsks: 0,
            }),
          };
    const {
      attempts: round,
      standings,
      payback,
    } = roundStandings({
      training,
      round: training.round,
      versions,
      status,
      spentUsd,
    });
    const roundEnd = training.roundEnds[training.round - 1] ?? null;
    const baseActive = target.activeVersion.id === training.baseVersionId;
    return {
      agent: { id: target.agentId, name: target.name },
      startedBy,
      // The latest round's start: the training's in round 1 (trainer-continue design-server.md, KD-4).
      startedAt: training.roundStartedAt.toISOString(),
      round: training.round,
      baseVersion: base.number,
      status,
      failureReason:
        status === 'failed' ? (root.failure?.reason ?? null) : null,
      cappedAt: training.cappedAt?.toISOString() ?? null,
      spentUsd,
      capUsd: training.capUsd,
      pool: pool.map(({ number, subject, status: taskStatus }) => ({
        number,
        subject,
        status: taskStatus,
      })),
      activeVersion: target.activeVersion.number,
      goal: training.goal,
      attemptLimit: settings.trainingAttempts,
      openAttempt:
        training.attempts.find(
          (attempt) =>
            attempt.round === training.round && attempt.versionId === null,
        )?.number ?? null,
      base: versionTexts(base, base, skillRows, reader),
      tasks: await Promise.all(
        training.baseReplays.map(async (task) => ({
          task: livePast.includes(task.pastConversationId)
            ? this.textOf(texts, task.pastConversationId)
            : null,
          replay: await replay(task.replayId),
          excluded: task.excluded,
        })),
      ),
      attempts: await Promise.all(
        round.map(async ({ attempt, version }, index) => ({
          number: attempt.number,
          version: version.number,
          hypothesis: version.hypothesis,
          texts: versionTexts(version, base, skillRows, reader),
          pairs: await Promise.all(
            attempt.pairs.map(async (pair) => ({
              base: pair.base,
              attempt: pair.attempt,
              replay: await replay(pair.replayId),
              solved: pairSolved(pair, attempt.outcome),
            })),
          ),
          outcome: attempt.outcome,
          standing: standings[index] ?? null,
          canActivate:
            baseActive &&
            activatableAttempt({
              status,
              round: training.round,
              attempts: training.attempts,
              versionId: version.id,
            }) !== undefined,
          activatedAt: attempt.activatedAt,
        })),
      ),
      payback,
      roundEnd,
    };
  }

  /**
   * POST /api/library/:id/training/:trainingId/activate (Flow 3), by the starter only: the checks before the
   * transaction, then the transaction of `activateFor` with the base version expected and the time in the attempt's
   * record.
   */
  async activate(
    actor: AuthUser,
    recordId: string,
    trainingId: string,
    number: number,
  ): Promise<TrainingActivated> {
    const target = await this.allowedTarget(actor, recordId);
    const { training, root, ownerId } = await this.trainingOf(
      target,
      trainingId,
    );
    // Only the starter has read the attempts.
    if (ownerId !== actor.id) throw httpError('TRAINING_FORBIDDEN');
    const fields = { trainingId, round: training.round, version: number };
    const [versions, base] = await Promise.all([
      this.agents.trainingVersions(training.id),
      this.agents.findVersion(training.baseVersionId),
    ]);
    if (base === undefined)
      throw new Error(`Base version of training ${training.id} is missing`);
    const version = versions.find((candidate) => candidate.number === number);
    const attempt =
      version &&
      activatableAttempt({
        status: trainingStatus(TaskStatusSchema.parse(root.status)),
        round: training.round,
        attempts: training.attempts,
        versionId: version.id,
      });
    try {
      // 409 TRAINING_NOT_ACTIVATABLE while it runs, for no assessed attempt of the round or once one is on.
      if (version === undefined || attempt === undefined)
        throw httpError('TRAINING_NOT_ACTIVATABLE');
      const activated = await this.activateFor(actor, target, {
        trainingId: training.id,
        version,
        expectedNumber: base.number,
        mark: (at) =>
          this.trainings.update(training.id, {
            attempts: training.attempts.map((each) =>
              each === attempt
                ? { ...attempt, activatedAt: at.toISOString() }
                : each,
            ),
          }),
      });
      this.logger.info('training attempt activated', {
        ...fields,
        attempt: attempt.number,
        outcome: 'ok',
      });
      return activated;
    } catch (error) {
      if (error instanceof HttpException)
        this.logger.info('training activation refused', {
          ...fields,
          outcome: 'refused',
          reason: errorCodeOf(error),
        });
      throw error;
    }
  }

  /**
   * The activation of a training's attempt or a test run's version by its starter after the caller's checks
   * (design-training.md, Flow 3; design-trainer-dialog.md): one transaction — the version's skill pairs
   * (`activateSkills`), the agent's pointer guarded by the expected active version — `stale` rolls back (409
   * TRAINING_BASE_CHANGED) —, then the caller's mark with the activation's time and the audit.
   */
  async activateFor(
    actor: TrainingActor,
    target: TrainingTarget,
    change: {
      readonly trainingId: string;
      readonly version: AgentVersionRow;
      readonly expectedNumber: number;
      readonly mark: (activatedAt: Date) => Promise<void>;
    },
  ): Promise<TrainingActivated> {
    const { trainingId, version, expectedNumber } = change;
    return this.db.transaction(async () => {
      await this.activateSkills(actor, target, trainingId, version);
      const outcome = await this.agents.activateVersion({
        agentId: target.agentId,
        versionId: version.id,
        expectedNumber,
        name: target.name,
        description: target.description,
      });
      if (outcome === 'stale') throw httpError('TRAINING_BASE_CHANGED');
      if (outcome === 'name_taken')
        throw new Error(
          `Activation of training ${trainingId} found the agent's own name taken`,
        );
      const activatedAt = new Date();
      await change.mark(activatedAt);
      await this.auditLog.record({
        kind: 'training_activate',
        actor: actor.id,
        objectType: AUDIT_OBJECT_TYPE,
        objectId: target.agentId,
        before: { version: expectedNumber },
        after: { version: version.number, trainingId },
        outcome: 'ok',
      });
      return {
        version: version.number,
        activatedAt: activatedAt.toISOString(),
      };
    });
  }

  /**
   * Inside the activation's transaction, each skill pair of the version in order (`pinActivation`): a draft this
   * training wrote is switched on at its pinned version, any other record must be one the starter may attach to
   * this agent. The first pair that fails is 409 TRAINING_SKILL_UNAVAILABLE with the skill's name.
   */
  private async activateSkills(
    actor: TrainingActor,
    target: TrainingTarget,
    trainingId: string,
    version: AgentVersionRow,
  ): Promise<void> {
    const pins = contentOf(version).skills;
    if (pins.length === 0) return;
    const rows = await this.agents.findVersions(
      pins.map((pin) => pin.versionId),
    );
    const attachable = await this.library.attachableSkills(
      actor.id,
      target.agentId,
    );
    for (const pin of pins) {
      const row = rows.find((candidate) => candidate.id === pin.versionId);
      if (row === undefined)
        throw new Error(
          `Skill version ${pin.versionId} of version ${version.id} is missing`,
        );
      const decision = pinActivation({
        trainingId,
        skill: {
          trainingId: row.trainingId,
          draft: row.activeVersionId === null,
        },
        attachable: attachable.some((skill) => skill.recordId === pin.recordId),
      });
      if (decision === 'keep') continue;
      if (
        decision === 'activate' &&
        (await this.agents.activateDraft({
          agentId: pin.recordId,
          versionId: pin.versionId,
        })) === 'activated'
      )
        continue;
      const reason = decision === 'activate' ? 'name_taken' : 'unavailable';
      this.logger.info('training activation skill refused', {
        trainingId,
        recordId: pin.recordId,
        outcome: 'refused',
        reason,
      });
      throw httpErrorWith('TRAINING_SKILL_UNAVAILABLE', {
        skill: row.name,
        reason,
      });
    }
  }

  /** The `trainings` row of a trainer, by its conversation; `undefined` — the conversation is no trainer's. */
  ofConversation(trainerId: string): Promise<TrainingRow | undefined> {
    return this.trainings.find(trainerId);
  }

  /** The `trainings` row of the training the agent belongs to (`trainingIdOf`); `undefined` — none. */
  async ofAgent(
    agentId: string,
    ownerId: string,
  ): Promise<TrainingRow | undefined> {
    const trainingId = await trainingIdOf(
      this.tasks,
      await this.tasks.get(agentId, ownerId),
    );
    return trainingId === null ? undefined : this.trainings.find(trainingId);
  }

  /**
   * The `training` field of a view of `agentId`, a trainer or an agent below it (`trainingOf`), with the row's agent
   * read, deleted ones too; `null` without a training row.
   */
  async conversationTraining(
    row: TrainingRow | undefined,
    view: {
      readonly agentId: string;
      readonly run: TestRunSummary | null;
      readonly closedReason: TrainerClosedReason | null;
    },
  ): Promise<ConversationTraining> {
    return trainingOf(
      row,
      view.agentId,
      row?.agentId == null ? undefined : await this.agents.findAny(row.agentId),
      view.run,
      view.closedReason,
    );
  }

  /**
   * The summary of a test run's row in its trainer's view (KD-9) from the row, the trainer's status, the pool, the versions and
   * the selection of the trainer's history (`entries`).
   */
  async runSummary(
    row: TrainingRow,
    entries: readonly HistoryEntry[],
  ): Promise<TestRunSummary> {
    const [status, pool, proposed, agent, takenAgent] = await Promise.all([
      this.rootStatus(row.id),
      this.sessionTasks.list(row.id),
      this.agents.trainingVersions(row.id),
      row.agentId === null ? undefined : this.agents.findAny(row.agentId),
      row.takenAgentId === null
        ? undefined
        : this.agents.findAny(row.takenAgentId),
    ]);
    return testRunSummary({
      row,
      status,
      pool,
      proposed: proposed.length,
      agent,
      takenAgent,
      entries,
    });
  }

  /**
   * Why the trainer's conversation of `row` takes no message or retry now, `null` when it takes one (trainer-continue
   * design-server.md, KD-1): the rule over the trainer's status and the agent's deletion; a test run's takes none.
   */
  async closedReason(row: TrainingRow): Promise<TrainerClosedReason | null> {
    return this.closedReasonAt(row, await this.rootStatus(row.id));
  }

  /**
   * The check of a message or a retry to a trainer's conversation before anything is written (trainer-continue
   * design-server.md, KD-1, KD-2, Flows 1–3): 409 TRAINER_NOT_ACCEPTING with the closing reason; a delivery that
   * revives a finished root passes the start's checks with the starter's current rights — 403 TRAINING_FORBIDDEN,
   * 409 SELF_LEARNING_OFF, TRAINING_RUNNING, TEST_RUN_RUNNING —, and a message that revives opens a new spend window:
   * the tree's spend now plus the settings' cap, with the cap mark cleared. It writes in the caller's transaction, so
   * the window commits with the message. A message to a waiting root whose tree spent its cap opens a window too; a
   * retry, and a message to a root still within its cap, leave the cap as it is.
   */
  async admit(
    row: TrainingRow,
    ownerId: string,
    delivery: TrainerDelivery,
  ): Promise<void> {
    const rootStatus = await this.rootStatus(row.id);
    const fields = {
      trainingId: row.id,
      agentId: row.agentId,
      ownerId,
      delivery,
    };
    const reason = await this.closedReasonAt(row, rootStatus);
    if (reason !== null) {
      this.logger.info('trainer delivery refused', { ...fields, reason });
      throw httpError('TRAINER_NOT_ACCEPTING', reason);
    }
    const unfinished = trainingStatus(rootStatus) === 'running';
    if (!unfinished) {
      try {
        await this.revivalChecks(row, ownerId);
      } catch (error) {
        this.logger.info('trainer revival refused', {
          ...fields,
          reason: errorCodeOf(error),
        });
        throw error;
      }
    }
    if (delivery === 'retry') return;
    const spentUsd = Number(await this.modelCalls.sumTree(row.id));
    // The call that crossed the cap may have finished and left the root waiting: without a new window the message
    // would be refused at its model call and get no answer.
    if (unfinished && !(rootStatus === 'waiting' && spentUsd >= row.capUsd))
      return;
    const { trainingCapUsd } = await this.selfLearningSettings();
    await openSpendWindow(
      { trainingRows: this.trainings, logger: this.logger },
      { trainingId: row.id, ownerId, spentUsd, trainingCapUsd },
    );
  }

  /** The user as a training actor, with the rights read now: a revival's or a trainer tool's starter. */
  async actorOf(ownerId: string): Promise<TrainingActor> {
    return { id: ownerId, ...(await this.identity.rightsOf(ownerId)) };
  }

  /** The start's checks for a revival of `row` by its starter (KD-1), with his rights read now. */
  private async revivalChecks(
    row: TrainingRow,
    ownerId: string,
  ): Promise<void> {
    const actor = await this.actorOf(ownerId);
    if (row.agentId === null)
      throw new Error(`Training ${row.id} has no agent`);
    const { running } = await this.startableTarget(actor, row.agentId);
    if (running !== undefined) throw httpError('TRAINING_RUNNING');
  }

  /**
   * The check of a message that asks for the test-run trainer, before anything is written: 403 TRAINING_FORBIDDEN
   * without `trainOwn`, 409 TEST_RUN_RUNNING while the sender has an unfinished test run.
   */
  async checkTestRunStart(ownerId: string): Promise<void> {
    if (!(await this.identity.rightsOf(ownerId)).trainOwn)
      throw httpError('TRAINING_FORBIDDEN');
    const running = await this.trainings.runningTestRun(ownerId);
    if (running !== undefined)
      throw testRunRunning(running.threadId, running.title ?? '');
  }

  /**
   * The start's checks of a training before its start (Flow 1): the agent the actor may train, no running test run of
   * it, self-learning on; with the agent's running training, which the start refuses by its own exclusive key.
   */
  private async startableTarget(
    actor: TrainingActor,
    recordId: string,
  ): Promise<{ target: TrainingTarget; running: TrainingRow | undefined }> {
    const target = await this.allowedTarget(actor, recordId);
    // Before the flag: the agent of a running test run has it off (design-test-run.md, DC-6).
    const unfinished = await this.trainings.unfinishedOf(target.agentId);
    const testRun = unfinished.find((row) => row.description !== null);
    if (testRun !== undefined) {
      const { rootId } = await this.rootRow(testRun.id);
      throw testRunRunning(
        rootId,
        (await this.conversations.find(rootId))?.title ?? '',
      );
    }
    // A default agent never learns; its flag is off by the library's rules.
    if (target.builtinKey !== null || !target.selfLearning)
      throw httpError('SELF_LEARNING_OFF');
    return {
      target,
      running: unfinished.find((row) => row.description === null),
    };
  }

  /** The closing reason of `row` with its trainer's status read (KD-1). */
  private async closedReasonAt(
    row: TrainingRow,
    rootStatus: TaskStatus,
  ): Promise<TrainerClosedReason | null> {
    const agent =
      row.agentId === null ? undefined : await this.agents.findAny(row.agentId);
    return trainerClosedReason({
      testRun: row.description !== null,
      rootStatus,
      agentDeleted: agent !== undefined && agent.deletedAt !== null,
    });
  }

  private async rootStatus(trainingId: string): Promise<TaskStatus> {
    return TaskStatusSchema.parse((await this.rootRow(trainingId)).status);
  }

  /** The agent for the actor, when the rule lets them train it; 404 RECORD_NOT_FOUND, 403 TRAINING_FORBIDDEN. */
  private async allowedTarget(
    actor: TrainingActor,
    recordId: string,
  ): Promise<TrainingTarget> {
    const target = await this.library.trainingTarget(actor, recordId);
    if (!canTrain(actor, target)) throw httpError('TRAINING_FORBIDDEN');
    return target;
  }

  /**
   * The training of this agent with its root task; another agent's, a test run, a missing one or a deleted
   * tree — 404 TRAINING_NOT_FOUND.
   */
  private async trainingOf(
    target: TrainingTarget,
    trainingId: string,
  ): Promise<{
    training: AgentTrainingRow;
    root: RuntimeTaskRow;
    ownerId: string;
  }> {
    const [training, root] = isUuid(trainingId)
      ? await Promise.all([
          this.trainings.find(trainingId),
          this.taskRows.find(trainingId),
        ])
      : [];
    if (
      training === undefined ||
      training.description !== null ||
      training.baseVersionId === null ||
      training.agentId !== target.agentId ||
      root === undefined ||
      root.deletedAt !== null ||
      root.ownerId === null
    )
      throw httpError('TRAINING_NOT_FOUND');
    return {
      training: {
        ...training,
        agentId: target.agentId,
        baseVersionId: training.baseVersionId,
      },
      root,
      ownerId: root.ownerId,
    };
  }

  private async runningOf(
    training: TrainingRow,
    actorId: string,
  ): Promise<NonNullable<TrainingState['running']>> {
    const root = await this.rootRow(training.id);
    return {
      id: training.id,
      startedBy: await this.nameOf(root.ownerId),
      startedAt: root.createdAt.toISOString(),
      spentUsd: Number(await this.modelCalls.sumTree(training.id)),
      capUsd: training.capUsd,
      startedByMe: root.ownerId === actorId,
    };
  }

  /** The latest finished training for its starter only (FR-15); `null` for anybody else. */
  private async finishedOf(
    training: TrainingRow,
    actorId: string,
  ): Promise<TrainingState['lastFinished']> {
    const [root, versions, spent] = await Promise.all([
      this.rootRow(training.id),
      this.agents.trainingVersions(training.id),
      this.modelCalls.sumTree(training.id),
    ]);
    if (root.ownerId !== actorId) return null;
    const status = trainingStatus(TaskStatusSchema.parse(root.status));
    if (root.finishedAt === null)
      throw new Error(`Finished training ${training.id} has no end time`);
    const { trainingRound } = roundStandings({
      training,
      round: training.round,
      versions,
      status,
      spentUsd: Number(spent),
    });
    return {
      id: training.id,
      finishedAt: root.finishedAt.toISOString(),
      status,
      recommended: (trainingRound?.recommended.length ?? 0) > 0,
    };
  }

  /** The `trainer` task of a training the repository found through it. */
  private async rootRow(trainingId: string): Promise<RuntimeTaskRow> {
    const root = await this.taskRows.find(trainingId);
    if (root === undefined)
      throw new Error(`Training ${trainingId} has no trainer task`);
    return root;
  }

  private async nameOf(userId: string | null): Promise<string> {
    const [user] = await this.identity.userNames(
      userId === null ? [] : [userId],
    );
    if (user === undefined) throw new Error(`Starter ${userId} is missing`);
    return user.name;
  }

  /** The latest round's past tasks whose trees their owners have not deleted. */
  private async livePastTasks(training: TrainingRow): Promise<string[]> {
    const rows = await Promise.all(
      training.baseReplays.map((task) =>
        this.taskRows.find(task.pastConversationId),
      ),
    );
    return rows.flatMap((row) =>
      row !== undefined && row.deletedAt === null ? [row.taskId] : [],
    );
  }

  private textOf(
    texts: readonly { conversationId: string; text: string }[],
    conversationId: string,
  ): string {
    const found = texts.find((text) => text.conversationId === conversationId);
    if (found === undefined)
      throw new Error(`Past task ${conversationId} has no task entry`);
    return taskQuestion(found.text);
  }

  private async selfLearningSettings() {
    return (await this.settings.read('self_learning_settings')).value;
  }
}
