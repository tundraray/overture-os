import { HttpException, Inject, Injectable } from '@nestjs/common';
import { LOGGER, type Logger } from '@overture-os/common';
import {
  reportOf,
  trainingIdOf,
  taskQuestion,
  TrainingOperations,
} from '@overture-os/agents';
import {
  type ConversationTraining,
  type HistoryEntry,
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
import { runNumbers, sum, versionTexts } from './run-numbers';
import { testRunSummary } from './test-run-summary';
import {
  canTrain,
  recommendation,
  trainerClosedReason,
  trainingOf,
  trainingStatus,
} from './training-rules';
import { testRunRunning } from './training.errors';
import { httpError } from '../common/api-error';

/** The machine code of a refusal for the log: an API answer's `errorCode`, else the error's name. */
function errorCodeOf(error: unknown): string {
  if (error instanceof HttpException) {
    const body = error.getResponse();
    if (typeof body === 'object' && 'errorCode' in body)
      return String(body.errorCode);
  }
  return error instanceof Error ? error.name : 'unknown';
}

/** Who acts on a training: the user of a request, or a trainer's starter read by his id. */
type TrainingActor = LibraryActor & UserRights;

/** What reaches a trainer's root: a message or a retry of its failed turn. */
type TrainerDelivery = 'message' | 'retry';

/**
 * The training routes (self-learning design-training.md, KD-7, KD-8, Flow 1, Flow 4): every route first finds
 * the agent for the actor (`LibraryService.trainingTarget`) and asks `canTrain`; the state answers without the
 * right too, with nothing about a training in it. The view and the recommendation are computed on read.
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
    const capUsd = await this.capUsd();
    if (!canTrain(actor, target))
      return {
        canTrain: false,
        selfLearning: target.selfLearning,
        capUsd,
        running: null,
        lastFinished: null,
      };
    const [running, last] = await Promise.all([
      this.trainings.running(target.agentId),
      this.trainings.latestFinished(target.agentId),
    ]);
    return {
      canTrain: true,
      selfLearning: target.selfLearning,
      capUsd,
      running:
        running === undefined || running.description !== null
          ? null
          : await this.runningOf(running, actor.id),
      lastFinished:
        last === undefined ? null : await this.finishedOf(last, actor.id),
    };
  }

  /** POST /api/library/:id/training (Flow 1). 404, 403, 409 TEST_RUN_RUNNING, SELF_LEARNING_OFF, TRAINING_RUNNING, TRAINING_NO_PAST_TASKS, START_REFUSED. */
  async start(actor: AuthUser, recordId: string): Promise<TrainingStarted> {
    const { target } = await this.startableTarget(actor, recordId);
    const result = await this.operations.start({
      ownerId: actor.id,
      agentId: target.agentId,
      agentName: target.name,
      baseVersion: target.activeVersion,
      capUsd: await this.capUsd(),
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
    // The tree before the training row: the cap's stop and its mark commit together, so a root read as stopped
    // is always followed by a row that carries the mark.
    const tree = isUuid(trainingId)
      ? await this.tasks.listTree(trainingId, actor.id)
      : [];
    const { training, ownerId } = await this.trainingOf(target, trainingId);
    if (ownerId !== actor.id) throw httpError('TRAINING_NOT_FOUND');
    const root = tree.find((task) => task.taskId === training.id);
    if (root === undefined) throw httpError('TRAINING_NOT_FOUND');
    const status = trainingStatus(root.status);
    // A past task's text never comes from a deleted one.
    const livePast = await this.livePastTasks(training);
    const [base, proposed, pool, startedBy, spent, texts] = await Promise.all([
      this.agents.findVersion(training.baseVersionId),
      this.proposedOf(training),
      this.sessionTasks.list(training.id),
      this.nameOf(ownerId),
      this.modelCalls.sumTree(training.id),
      this.messages.taskTexts(livePast),
    ]);
    if (base === undefined)
      throw new Error(`Base version of training ${training.id} is missing`);
    const replay = async (replayId: string | null) =>
      replayId === null
        ? null
        : {
            conversationId: replayId,
            ...(await runNumbers(
              { messages: this.messages, modelCalls: this.modelCalls },
              tree,
              replayId,
            )),
          };
    const comparisons = await Promise.all(
      training.comparisons.map(async (element) => ({
        task: livePast.includes(element.pastConversationId)
          ? this.textOf(texts, element.pastConversationId)
          : null,
        verdict: element.verdict,
        reason: element.reason,
        base: await replay(element.baseReplayId),
        proposed: await replay(element.proposedReplayId),
      })),
    );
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
      spentUsd: Number(spent),
      capUsd: training.capUsd,
      pool: pool.map(({ number, subject, status: taskStatus }) => ({
        number,
        subject,
        status: taskStatus,
      })),
      proposal: {
        version: proposed?.number ?? null,
        base: versionTexts(base.content),
        proposed:
          proposed === undefined ? null : versionTexts(proposed.content),
        changes: proposed?.changes ?? null,
        explanation:
          proposed === undefined && root.status === 'completed'
            ? reportOf(root.result)
            : null,
      },
      comparisons,
      totals: {
        base: sum(comparisons.map((element) => element.base)),
        proposed: sum(comparisons.map((element) => element.proposed)),
      },
      recommended: recommendation(
        status,
        proposed !== undefined,
        training.comparisons,
      ),
      activatedAt: training.activatedAt?.toISOString() ?? null,
      activeVersion: target.activeVersion.number,
      canActivate:
        status !== 'running' &&
        proposed !== undefined &&
        training.activatedAt === null &&
        target.activeVersion.id === training.baseVersionId,
    };
  }

  /**
   * POST /api/library/:id/training/:trainingId/activate (KD-7, Flow 4), by the starter only. The checks before the transaction, then
   * one transaction whose first write is the agent's pointer guarded by the base version: `stale` rolls back
   * (409 TRAINING_BASE_CHANGED); then the training's mark and the audit. Memory and documents stay.
   */
  async activate(
    actor: AuthUser,
    recordId: string,
    trainingId: string,
  ): Promise<TrainingActivated> {
    const target = await this.allowedTarget(actor, recordId);
    const { training, root, ownerId } = await this.trainingOf(
      target,
      trainingId,
    );
    // Only the starter has read the diff.
    if (ownerId !== actor.id) throw httpError('TRAINING_FORBIDDEN');
    // 409 TRAINING_NOT_ACTIVATABLE while it runs, without a version or once activated.
    const [version, base] = await Promise.all([
      this.proposedOf(training),
      this.agents.findVersion(training.baseVersionId),
    ]);
    if (
      trainingStatus(TaskStatusSchema.parse(root.status)) === 'running' ||
      version === undefined ||
      training.activatedAt !== null
    )
      throw httpError('TRAINING_NOT_ACTIVATABLE');
    if (base === undefined)
      throw new Error(`Base version of training ${training.id} is missing`);
    return this.activateFor(actor, target, {
      trainingId: training.id,
      version,
      expectedNumber: base.number,
      testRun: false,
    });
  }

  /**
   * The activation of a training's or a test run's version by its starter after the caller's checks (design-training.md,
   * KD-7; design-trainer-dialog.md): one transaction whose first write is the agent's pointer
   * guarded by the expected active version — `stale` rolls back (409 TRAINING_BASE_CHANGED) —, then the mark —
   * once for a training, at every activation for a test run — and the audit.
   */
  async activateFor(
    actor: AuthUser,
    target: TrainingTarget,
    change: {
      readonly trainingId: string;
      readonly version: AgentVersionRow;
      readonly expectedNumber: number;
      readonly testRun: boolean;
    },
  ): Promise<TrainingActivated> {
    const { trainingId, version, expectedNumber } = change;
    return this.db.transaction(async () => {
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
      if (change.testRun)
        await this.trainings.markActivated(trainingId, actor.id);
      else if (!(await this.trainings.activate(trainingId, actor.id)))
        throw httpError('TRAINING_NOT_ACTIVATABLE');
      await this.auditLog.record({
        kind: 'training_activate',
        actor: actor.id,
        objectType: AUDIT_OBJECT_TYPE,
        objectId: target.agentId,
        before: { version: expectedNumber },
        after: { version: version.number, trainingId },
        outcome: 'ok',
      });
      const activated = await this.trainings.find(trainingId);
      if (activated?.activatedAt == null)
        throw new Error(`Training ${trainingId} lost its activation mark`);
      return {
        version: version.number,
        activatedAt: activated.activatedAt.toISOString(),
      };
    });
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
    const capUsd = spentUsd + (await this.capUsd());
    await this.trainings.openWindow(row.id, capUsd);
    this.logger.info('trainer spend window opened', { ...fields, capUsd });
  }

  /** The start's checks for a revival of `row` by its starter (KD-1), with his rights read now. */
  private async revivalChecks(
    row: TrainingRow,
    ownerId: string,
  ): Promise<void> {
    const actor: TrainingActor = {
      id: ownerId,
      ...(await this.identity.rightsOf(ownerId)),
    };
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
    const running = await this.trainings.running(target.agentId);
    if (running?.description != null) {
      const { rootId } = await this.rootRow(running.id);
      throw testRunRunning(
        rootId,
        (await this.conversations.find(rootId))?.title ?? '',
      );
    }
    // A default agent never learns; its flag is off by the library's rules.
    if (target.builtinKey !== null || !target.selfLearning)
      throw httpError('SELF_LEARNING_OFF');
    return { target, running };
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
    const [root, version] = await Promise.all([
      this.rootRow(training.id),
      this.proposedOf(training),
    ]);
    if (root.ownerId !== actorId) return null;
    const status = trainingStatus(TaskStatusSchema.parse(root.status));
    if (root.finishedAt === null)
      throw new Error(`Finished training ${training.id} has no end time`);
    return {
      id: training.id,
      finishedAt: root.finishedAt.toISOString(),
      status,
      recommended: recommendation(
        status,
        version !== undefined,
        training.comparisons,
      ),
    };
  }

  /** The version the training's latest round proposed (trainer-continue design-server.md, KD-4). */
  private async proposedOf(
    training: TrainingRow,
  ): Promise<AgentVersionRow | undefined> {
    if (training.proposedVersionId === null) return undefined;
    const version = await this.agents.findVersion(training.proposedVersionId);
    if (version === undefined)
      throw new Error(
        `Training ${training.id} lost its version ${training.proposedVersionId}`,
      );
    return version;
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

  /** The training's past tasks whose trees their owners have not deleted. */
  private async livePastTasks(training: TrainingRow): Promise<string[]> {
    const rows = await Promise.all(
      training.comparisons.map((element) =>
        this.taskRows.find(element.pastConversationId),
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

  private async capUsd(): Promise<number> {
    return (await this.settings.read('self_learning_settings')).value
      .trainingCapUsd;
  }
}
