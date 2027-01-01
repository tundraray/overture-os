import { Inject, Injectable } from '@nestjs/common';

import {
  checkedVersionIds,
  checkVersionIds,
  pinnedVersionIds,
  taskQuestion,
  trainingIdOf,
  TrainingOperations,
  versionSkills,
  type TrainingReader,
} from '@overture-os/agents';
import { LOGGER, type Logger } from '@overture-os/common';
import {
  DeepAgentContentSchema,
  type CheckTask,
  type ConversationTraining,
  type StartTrainingBody,
  type TrainerClosedReason,
  type TrainingActivated,
  type TrainingStarted,
  type TrainingState,
  type TrainingView,
} from '@overture-os/contracts';
import {
  AgentsRepository,
  ConversationsRepository,
  Db,
  MessagesRepository,
  RuntimeModelCallsRepository,
  RuntimeTasksRepository,
  TrainingChecksRepository,
  TrainingsRepository,
  type AgentVersionRow,
  type RuntimeTaskRow,
  type StartedCheckRow,
  type TrainingRow,
} from '@overture-os/db';
import { TaskControl } from '@overture-os/runtime';

import { AuditLog } from '../audit';
import {
  errorCodeOf,
  httpError,
  httpErrorWith,
  isUuid,
  type AuthUser,
} from '../common';
import { TEXTS } from '../i18n';
import { IdentityDirectory, type UserRights } from '../identity';
import {
  AUDIT_OBJECT_TYPE,
  LibraryService,
  type LibraryActor,
  type TrainingTarget,
} from '../library';

import { checkSummaries, checkViews, trainingStatus } from './check-views';
import { canTrain, pinActivation } from './training-rules';
import { testRunRunning } from './training.errors';

/** Who trains or activates: the library's actor with the training rights read for the request or the step. */
export type TrainingActor = LibraryActor & UserRights;

/**
 * The trainings of agents, existing and new. A start and the state first find the agent for the actor
 * (`LibraryService.trainingTarget`) and ask `canTrain`; a view answers the training's starter only and is computed on
 * read.
 */
@Injectable()
export class TrainingService {
  private readonly logger: Logger;

  constructor(
    private readonly db: Db,
    private readonly library: LibraryService,
    private readonly identity: IdentityDirectory,
    private readonly auditLog: AuditLog,
    private readonly operations: TrainingOperations,
    private readonly tasks: TaskControl,
    private readonly trainings: TrainingsRepository,
    private readonly taskRows: RuntimeTasksRepository,
    private readonly agents: AgentsRepository,
    private readonly checks: TrainingChecksRepository,
    private readonly conversations: ConversationsRepository,
    private readonly messages: MessagesRepository,
    private readonly modelCalls: RuntimeModelCallsRepository,
    @Inject(LOGGER) logger: Logger,
  ) {
    this.logger = logger.child({ service: 'training' });
  }

  /** GET /api/library/:id/training. 404 RECORD_NOT_FOUND. */
  async state(actor: AuthUser, recordId: string): Promise<TrainingState> {
    const target = await this.library.trainingTarget(actor, recordId);

    if (!canTrain(actor, target)) {
      return {
        canTrain: false,
        selfLearning: target.selfLearning,
        running: null,
        lastFinished: null,
      };
    }

    const [running, last] = await Promise.all([
      this.trainings.runningTraining(target.agentId),
      this.trainings.latestFinished(target.agentId),
    ]);

    return {
      canTrain: true,
      selfLearning: target.selfLearning,
      running:
        running === undefined ? null : await this.runningOf(running, actor.id),
      lastFinished:
        last === undefined ? null : await this.finishedOf(last, actor.id),
    };
  }

  /** POST /api/library/:id/training. 404, 403, 409 TEST_RUN_RUNNING, SELF_LEARNING_OFF, TRAINING_RUNNING, START_REFUSED. */
  async start(
    actor: AuthUser,
    recordId: string,
    body: StartTrainingBody,
  ): Promise<TrainingStarted> {
    const { target } = await this.startableTarget(actor, recordId);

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
      goal,
    });

    switch (result.kind) {
      case 'started':
        return { trainingId: result.trainingId };
      case 'running':
        throw httpError('TRAINING_RUNNING');
      case 'refused':
        throw httpError('START_REFUSED', result.reason);
    }
  }

  /** GET /api/trainings/:trainingId. 404 TRAINING_NOT_FOUND. */
  async view(actor: AuthUser, trainingId: string): Promise<TrainingView> {
    const { training, task } = await this.ownTraining(actor.id, trainingId);

    const [checks, proposed, agent, spent, headers] = await Promise.all([
      this.checks.ofTrainings([training.id]),
      this.agents.trainingVersions(training.id),
      training.agentId === null
        ? undefined
        : this.agents.findAny(training.agentId),
      this.modelCalls.sumRuns([training.id]),
      this.library.listVisible(actor.id),
    ]);

    const inChecks = await this.versionsOf(checks);

    const versions = [
      ...new Map(
        [...proposed, ...inChecks].map((version) => [version.id, version]),
      ).values(),
    ].sort((a, b) => a.number - b.number);

    const skillRows = await this.agents.findVersions(
      pinnedVersionIds(versions.map(contentOf)),
    );

    const reader = { trainingId: training.id, ownerId: actor.id, headers };
    const checked = checkedVersionIds(checks.map(({ check }) => check));
    const status = trainingStatus(task.status);
    const live = agent?.deletedAt === null;

    return {
      id: training.id,
      startedAt: task.createdAt.toISOString(),
      status,
      failureReason:
        status === 'failed'
          ? ((await this.tasks.get(training.id, actor.id)).failure?.reason ??
            null)
          : null,
      spentUsd: spent.get(training.id)!,
      goal: training.goal,
      description: training.description,
      agent:
        agent === undefined
          ? null
          : {
              id: agent.id,
              name: agent.name,
              description: agent.description,
              deleted: !live,
              content: contentOf(agent),
            },
      activeVersion: live ? agent.version : null,
      versions: versions.map((version) => ({
        number: version.number,
        hypothesis: version.hypothesis,
        texts: versionTexts(version, skillRows, reader),
        canActivate:
          live && checked.has(version.id) && agent.versionId !== version.id,
        activatedAt:
          training.activations.findLast(
            ({ versionId }) => versionId === version.id,
          )?.activatedAt ?? null,
      })),
      checks: checkViews(
        {
          checks,
          numbers: numbersOf(versions),
          testRun: training.description !== null,
        },
        await this.taskTexts(checks, actor.id),
      ),
      canDelete: training.description !== null && status !== 'running' && live,
    };
  }

  /**
   * POST /api/trainings/:trainingId/activate and the trainer's `activate_version`, for the training's starter: 404
   * TRAINING_NOT_FOUND, RECORD_NOT_FOUND, 403 TRAINING_FORBIDDEN, 409 TRAINING_NOT_ACTIVATABLE — no check of the
   * training checked the version, or it is active already —, TRAINING_SKILL_UNAVAILABLE. One transaction: the
   * version's skills, the agent's active version, the training's record of it and the audit.
   */
  async activate(
    actor: TrainingActor,
    trainingId: string,
    number: number,
  ): Promise<TrainingActivated> {
    const { training } = await this.ownTraining(actor.id, trainingId);
    if (training.agentId === null) throw httpError('RECORD_NOT_FOUND');

    const target = await this.allowedTarget(actor, training.agentId);
    const checks = await this.checks.ofTrainings([training.id]);

    const versions = await this.agents.findVersions([
      ...checkedVersionIds(checks.map(({ check }) => check)),
    ]);

    const version = versions.find((candidate) => candidate.number === number);
    if (version === undefined || version.id === target.activeVersion.id) {
      throw httpError('TRAINING_NOT_ACTIVATABLE');
    }

    return this.db.transaction(async () => {
      await this.activateSkills(actor, target, training.id, version);

      const outcome = await this.agents.activateVersion({
        agentId: target.agentId,
        versionId: version.id,
        expectedNumber: target.activeVersion.number,
        name: target.name,
        description: target.description,
      });

      // Another version was made active since the read above.
      if (outcome === 'stale') throw httpError('TRAINING_NOT_ACTIVATABLE');
      if (outcome === 'name_taken') {
        throw new Error(
          `Activation of training ${training.id} found the agent's own name taken`,
        );
      }

      await this.trainings.update(training.id, {
        activations: [
          ...training.activations,
          { versionId: version.id, activatedAt: new Date().toISOString() },
        ],
      });

      await this.auditLog.record({
        kind: 'training_activate',
        actor: actor.id,
        objectType: AUDIT_OBJECT_TYPE,
        objectId: target.agentId,
        before: { version: target.activeVersion.number },
        after: { version: version.number, trainingId: training.id },
        outcome: 'ok',
      });

      return { version: version.number };
    });
  }

  /**
   * Inside the activation's transaction, each skill pair of the version in order (`pinActivation`): a draft a training of
   * the starter wrote is switched on at its pinned version, any other record must be one he may attach to this agent. The first pair that fails is 409 TRAINING_SKILL_UNAVAILABLE with the skill's name.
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
      if (row === undefined) {
        throw new Error(
          `Skill version ${pin.versionId} of version ${version.id} is missing`,
        );
      }

      const decision = pinActivation({
        starterId: actor.id,
        skill: {
          ownerId: row.ownerId,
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
      ) {
        continue;
      }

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
   * The `training` field of a view of `agentId` — a trainer, an agent below it or the chat that started it: the
   * training with its checks and its agent, a deleted one by its name only; `null` without a training.
   */
  async conversationTraining(
    row: TrainingRow | undefined,
    view: {
      readonly agentId: string;
      readonly closedReason: TrainerClosedReason | null;
    },
  ): Promise<ConversationTraining> {
    if (row === undefined) return null;

    const [root, agent, checks] = await Promise.all([
      this.rootRow(row.id),
      row.agentId === null ? undefined : this.agents.findAny(row.agentId),
      this.checks.ofTrainings([row.id]),
    ]);

    const testRun = row.description !== null;
    return {
      agentId: agent?.deletedAt === null ? row.agentId : null,
      trainingId: row.id,
      isRoot: row.id === view.agentId,
      testRun,
      status: trainingStatus(root.status),
      checks: checkSummaries({
        checks,
        numbers: numbersOf(await this.versionsOf(checks)),
        testRun,
      }),
      closedReason: view.closedReason,
      agentName: agent?.name ?? null,
    };
  }

  /**
   * Why the trainer's conversation of `row` takes no message or retry, `null` when it takes one, finished or not: a
   * test run's never does — the user answers its cards —, a training's does until its agent is deleted.
   */
  async closedReason(row: TrainingRow): Promise<TrainerClosedReason | null> {
    if (row.description !== null) return 'test_run';

    const agent =
      row.agentId === null ? undefined : await this.agents.findAny(row.agentId);

    return agent === undefined || agent.deletedAt !== null
      ? 'agent_deleted'
      : null;
  }

  /**
   * The check of a message or a retry to a trainer's conversation before anything is written: 409 TRAINER_NOT_ACCEPTING
   * with the closing reason; one that revives a finished trainer passes the start's checks with the starter's current
   * rights — 403 TRAINING_FORBIDDEN, 409 SELF_LEARNING_OFF, TRAINING_RUNNING, TEST_RUN_RUNNING.
   */
  async admit(row: TrainingRow, ownerId: string): Promise<void> {
    const fields = { trainingId: row.id, agentId: row.agentId, ownerId };
    const reason = await this.closedReason(row);
    if (reason !== null) {
      this.logger.info('trainer delivery refused', { ...fields, reason });
      throw httpError('TRAINER_NOT_ACCEPTING', reason);
    }

    const { status } = await this.rootRow(row.id);
    if (trainingStatus(status) === 'running') return;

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

  /** The user as a training actor, with the rights read now: a revival's or a trainer tool's starter. */
  async actorOf(ownerId: string): Promise<TrainingActor> {
    return { id: ownerId, ...(await this.identity.rightsOf(ownerId)) };
  }

  /** The start's checks for a revival of `row` by its starter, with his rights read now. */
  private async revivalChecks(
    row: TrainingRow,
    ownerId: string,
  ): Promise<void> {
    const actor = await this.actorOf(ownerId);
    if (row.agentId === null) {
      throw new Error(`Training ${row.id} has no agent`);
    }

    const { running } = await this.startableTarget(actor, row.agentId);
    if (running !== undefined) throw httpError('TRAINING_RUNNING');
  }

  /**
   * The check of a message that asks for the test-run trainer, before anything is written: 403 TRAINING_FORBIDDEN
   * without `trainOwn`, 409 TEST_RUN_RUNNING while the sender has an unfinished test run.
   */
  async checkTestRunStart(ownerId: string): Promise<void> {
    if (!(await this.identity.rightsOf(ownerId)).trainOwn) {
      throw httpError('TRAINING_FORBIDDEN');
    }

    const running = await this.trainings.runningTestRun(ownerId);
    if (running !== undefined) {
      throw testRunRunning(running.threadId, running.title ?? '');
    }
  }

  /**
   * The start's checks of a training before its start: the agent the actor may train, no running test run of
   * it he sees, self-learning on; with the agent's running training, which the start refuses by its own exclusive key.
   */
  private async startableTarget(
    actor: TrainingActor,
    recordId: string,
  ): Promise<{ target: TrainingTarget; running: TrainingRow | undefined }> {
    const target = await this.allowedTarget(actor, recordId);

    // Before the flag: the agent of a running test run has it off.
    const testRun = await this.trainings.runningTestRunOf(
      target.agentId,
      actor.id,
    );

    if (testRun !== undefined) {
      throw testRunRunning(testRun.threadId, testRun.title ?? '');
    }
    // A default agent never learns; its flag is off by the library's rules.
    if (target.builtinKey !== null || !target.selfLearning) {
      throw httpError('SELF_LEARNING_OFF');
    }

    return {
      target,
      running: await this.trainings.runningTraining(target.agentId),
    };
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
   * The training `starterId` started, with its trainer's task; another's, a missing one, one in a deleted conversation
   * or in a project he does not see — 404 TRAINING_NOT_FOUND.
   */
  private async ownTraining(
    starterId: string,
    trainingId: string,
  ): Promise<{ training: TrainingRow; task: RuntimeTaskRow }> {
    const training = isUuid(trainingId)
      ? await this.trainings.find(trainingId)
      : undefined;

    if (training === undefined) throw httpError('TRAINING_NOT_FOUND');

    const task = await this.rootRow(training.id);
    if (
      task.ownerId !== starterId ||
      (await this.conversations.root(task.rootId, starterId)) === undefined
    ) {
      throw httpError('TRAINING_NOT_FOUND');
    }

    return { training, task };
  }

  /** The versions in the checks. */
  private versionsOf(
    checks: readonly StartedCheckRow[],
  ): Promise<AgentVersionRow[]> {
    return this.agents.findVersions([
      ...new Set(checks.flatMap(({ check }) => checkVersionIds(check))),
    ]);
  }

  /** What each task of the checks asks; `null` for a past task deleted or in a project the reader does not see. */
  private async taskTexts(
    checks: readonly StartedCheckRow[],
    readerId: string,
  ): Promise<(task: CheckTask) => string | null> {
    const past = checks.flatMap(({ check }) =>
      check.tasks.flatMap((task) => task.pastConversationId ?? []),
    );

    const rows = await this.messages.taskTexts(
      await this.trainings.availablePastTasks([...new Set(past)], readerId),
    );

    const texts = new Map(
      rows.map(({ conversationId, text }) => [
        conversationId,
        taskQuestion(text),
      ]),
    );

    return ({ pastConversationId, text }) =>
      pastConversationId === null
        ? text
        : (texts.get(pastConversationId) ?? null);
  }

  private async runningOf(
    training: TrainingRow,
    actorId: string,
  ): Promise<NonNullable<TrainingState['running']>> {
    const root = await this.rootRow(training.id);
    return {
      id: training.id,
      startedAt: root.createdAt.toISOString(),
      spentUsd: Number(await this.modelCalls.sumTree(training.id)),
      startedByMe: root.ownerId === actorId,
    };
  }

  /** The latest finished training for its starter only; `null` for anybody else. */
  private async finishedOf(
    training: TrainingRow,
    actorId: string,
  ): Promise<TrainingState['lastFinished']> {
    const root = await this.rootRow(training.id);
    if (root.ownerId !== actorId) return null;

    if (root.finishedAt === null) {
      throw new Error(`Finished training ${training.id} has no end time`);
    }

    return {
      id: training.id,
      finishedAt: root.finishedAt.toISOString(),
      status: trainingStatus(root.status),
    };
  }

  /** The `trainer` task of a training the repository found through it. */
  private async rootRow(trainingId: string): Promise<RuntimeTaskRow> {
    const root = await this.taskRows.find(trainingId);
    if (root === undefined) {
      throw new Error(`Training ${trainingId} has no trainer task`);
    }

    return root;
  }
}

const numbersOf = (
  versions: readonly AgentVersionRow[],
): ReadonlyMap<string, number> =>
  new Map(versions.map(({ id, number }) => [id, number]));

const contentOf = ({ content }: { readonly content: unknown }) =>
  DeepAgentContentSchema.parse(content);

/**
 * The model, servers, prompts, scripts and procedures of a version, side by side with another on the result screen, and
 * its skills from the read versions of its pairs.
 */
function versionTexts(
  version: AgentVersionRow,
  skillRows: readonly AgentVersionRow[],
  reader: TrainingReader,
): TrainingView['versions'][number]['texts'] {
  const content = contentOf(version);
  const { model, servers, prompt, subagents, scripts, procedures } = content;
  return {
    model,
    servers,
    prompt,
    subagents: subagents.map((subagent) => ({
      name: subagent.name,
      prompt: subagent.prompt,
      model: subagent.model,
      servers: subagent.servers,
    })),
    scripts,
    procedures,
    skills: versionSkills(content, skillRows, reader),
  };
}
