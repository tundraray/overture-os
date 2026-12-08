import {
  AgentMessageKindSchema,
  ASK_USER_TOOL,
  SessionTaskStatusSchema,
  TEST_RUN_TOOLS,
  TRAINER_TOOLS,
  TRY_SCRIPT_TOOL,
} from '@overture-os/contracts';
import { type RecordHeader } from '../start/record-library';
import {
  AgentsRepository,
  ConversationTasksRepository,
  DocumentsRepository,
  RuntimeModelCallsRepository,
  type SessionTask,
  TrainingsRepository,
} from '@overture-os/db';
import type {
  StepContext,
  StepMessage,
  StepResult,
} from '@overture-os/runtime';
import { Inject } from '@nestjs/common';

import type { AccessGate } from '../access-gate';
import type { SessionHistory } from '../agent/agent-state';
import { BaseAgent } from '../agent/base-agent';
import { chatTurns } from '../agent/step/deliver';
import type { TurnAnswer, TurnEnd } from '../agent/step/model-step';
import type { StepPrelude } from '../agent/step/step-common';
import type { TurnTools } from '../agent/step/turn-tools';
import type { Attendance, ToolDeclaration } from '../tools/tool';
import type { Session } from '../session/sessions';
import {
  TASK_CREATE_TOOL,
  TASK_LIST_TOOLS,
} from '../tools/task-list/task-list-tools';
import { taskLine } from '../tools/task-list/task-list-rules';
import type { AgentTool } from '../tools/tool';
import { TrainerTools } from './trainer-tool-set';
import { FILES_AND_CODE } from '../agent/own-tools';
import { CODE_TASKS, TEST_RUN_FIXED_TASKS, TEST_RUN_MODEL_TASKS } from './pool';
import { nextTestRunMove, relayNote, runTestRunStep } from './test-run-step';
import { ACCESS_GATE } from '../agents.tokens';
import { AgentsProviders } from '../model/providers/provider-registry';
import type { StartDeps } from '../start/resolve-start';
import { RETRAIN_TOOL } from './retrain';
import {
  PROPOSAL_TASK,
  runTrainerStep,
  SUMMARY_TASK,
  trainingMove,
} from './trainer-step';

const PROPOSE_VERSION_TOOL = TRAINER_TOOLS[5];

/**
 * The trainer, the `trainer` task type: the root of a training, or the chat's sub-agent in a test run (self-learning
 * design-training.md, KD-1). It is not a chat — no root tools — and not a deep agent — no notepad, no report rule. It works through the pool its
 * start wrote into its task list: it cannot add tasks, and the list rule keeps the pool's set and order and
 * leaves the code tasks to code. While a round's code part runs its steps are code (`trainer-step.ts`,
 * `trainingMove`); a message of the user hands the turn back to its model, which answers or starts a new round
 * with `retrain`. With `testRun` in its task input it runs a test run instead (design-test-run.md, KD-1): its
 * own tools and pool, and the hand-over between the model and code of `test-run-step.ts`; it
 * talks with the user only through its cards — `ask_user`, `offer_agent`, `propose_plan` — and nothing below it asks
 * him anything.
 */
export class Trainer extends BaseAgent {
  /** The spend of a test run's runs, for the round's notice. */
  @Inject(RuntimeModelCallsRepository)
  readonly modelCallRows!: Pick<RuntimeModelCallsRepository, 'sumTasks'>;
  /** A trainer's training row, with its comparisons and tests. */
  @Inject(TrainingsRepository)
  readonly trainingRows!: Pick<
    TrainingsRepository,
    'find' | 'writeComparisons' | 'writeTests'
  >;
  /** The version its round proposed and the trained agent. */
  @Inject(AgentsRepository)
  readonly agentRows!: Pick<
    AgentsRepository,
    'findVersion' | 'trainingVersions' | 'findAny'
  >;
  /** The trainer's fixed task list (the pool of a training or a test run), written by its steps. */
  @Inject(ConversationTasksRepository)
  readonly sessionTaskRows!: Pick<
    ConversationTasksRepository,
    'list' | 'write'
  >;
  @Inject(TrainerTools) private readonly trainerTools!: TrainerTools;
  /** The report documents of past runs and replays. */
  @Inject(DocumentsRepository)
  readonly documentRows!: Pick<
    DocumentsRepository,
    'latestReport' | 'findInNotepad'
  >;
  @Inject(ACCESS_GATE) private readonly access!: AccessGate;
  @Inject(AgentsProviders)
  private readonly providers!: Pick<AgentsProviders, 'connection'>;

  /** The start check of its replays and test runs (`resolveStart`). */
  get startDeps(): StartDeps {
    return {
      library: this.library,
      access: this.access,
      providers: this.providers,
    };
  }

  /** `AGENT_MAX_DEPTH`: a replay or a test run is a child of the trainer. */
  get maxDepth(): number {
    return this.config.maxDepth;
  }

  /** The trainer's own tools (`TrainerTools`); its declaration picks those of its mode. */
  override get kindOwnTools(): readonly AgentTool[] {
    return this.trainerTools.tools;
  }

  /** Its reads of the trained agent, the trial run and the proposal: no other kind declares them. */
  protected override get kindTools(): readonly string[] {
    if (this.input.testRun === true) {
      const [, , , , definition, propose, , listModels] = TRAINER_TOOLS;
      return [
        ...TEST_RUN_TOOLS,
        ASK_USER_TOOL,
        definition,
        propose,
        listModels,
        TRY_SCRIPT_TOOL,
        ...FILES_AND_CODE,
      ];
    }
    return [...TRAINER_TOOLS, TRY_SCRIPT_TOOL, ...FILES_AND_CODE];
  }

  /** The trainer of a test run asks the user itself; a training's asks nobody. */
  protected override attendanceOf(): Attendance {
    return { kind: this.input.testRun === true ? 'user' : 'nobody' };
  }

  /** Its model adds no task to the pool (design-task-list.md «Список тренера»), so it is not offered `task_create`. */
  protected override get taskListTools(): readonly string[] {
    return TASK_LIST_TOOLS.filter((tool) => tool !== TASK_CREATE_TOOL);
  }

  protected override get fixedTasks(): readonly number[] {
    return this.input.testRun === true ? TEST_RUN_FIXED_TASKS : CODE_TASKS;
  }

  /**
   * A test run's hand-over is `testRunMove`; a training's is `trainingMove` (trainer-continue design-server.md, KD-5):
   * the model's step, or the replays and the judge by code while the round's code part runs.
   */
  override async modelStep(
    ctx: StepContext,
    session: Session,
    view: SessionHistory,
    turn: TurnTools,
    prelude?: StepPrelude,
  ): Promise<StepResult> {
    if (this.input.testRun === true) {
      const next = await nextTestRunMove(this, ctx);
      return next.move.kind === 'model'
        ? super.modelStep(ctx, session, view, turn, prelude)
        : runTestRunStep(this, ctx, next, view, prelude);
    }
    const [row, tasks] = await Promise.all([
      this.trainingRows.find(ctx.taskId),
      this.sessionTaskRows.list(ctx.taskId),
    ]);
    if (row === undefined)
      throw new Error(`Trainer ${ctx.taskId} has no training row`);
    const closed = (number: number) =>
      tasks.find((task) => task.number === number)?.status ===
      SessionTaskStatusSchema.enum.completed;
    const versionProposed = row.proposedVersionId !== null;
    const move = trainingMove({
      versionProposed,
      proposalClosed: closed(PROPOSAL_TASK),
      summaryClosed: closed(SUMMARY_TASK),
      messageDelivered: ctx.messages.some(
        (message) => message.kind === AgentMessageKindSchema.enum.user_message,
      ),
      // Read from the table: compaction may have hidden the loaded part of the history.
      proposedSinceLastMessage:
        versionProposed &&
        (await this.messageRows.succeededSinceLastMessage(
          ctx.taskId,
          PROPOSE_VERSION_TOOL,
        )),
    });
    return move === 'model'
      ? super.modelStep(ctx, session, view, turn, prelude)
      : runTrainerStep(this, ctx, row, view, prelude);
  }

  /** `retrain` is offered only in a training whose round's review ended: its task 4 is closed (KD-4). */
  override async offeredDeclaration(
    ctx: StepContext,
    listed: readonly RecordHeader[],
  ): Promise<ToolDeclaration> {
    const declaration = await super.offeredDeclaration(ctx, listed);
    if (!declaration.tools.includes(RETRAIN_TOOL)) return declaration;
    const proposal = (await this.sessionTaskRows.list(ctx.taskId)).find(
      (task) => task.number === PROPOSAL_TASK,
    );
    return proposal?.status === SessionTaskStatusSchema.enum.completed
      ? declaration
      : {
          ...declaration,
          tools: declaration.tools.filter((tool) => tool !== RETRAIN_TOOL),
        };
  }

  /** A user's message to a training starts a new turn, as a chat's does (trainer-continue KD-5). */
  override turnsAfterDelivery(
    turns: number,
    messages: readonly StepMessage[],
  ): number {
    return chatTurns(turns, messages);
  }

  /**
   * Its own rule (design-task-list.md «Список тренера»): the model's tasks of the pool still open keep its turn open
   * with a notice naming them; the code tasks are not its to close. In a test run without an agent yet there is no
   * such work: an answer without calls ends the run.
   */
  override async endOfTurn(
    ctx: StepContext,
    answer: TurnAnswer,
  ): Promise<TurnEnd> {
    const testRun = this.input.testRun === true;
    const end = await super.endOfTurn(ctx, answer);
    if (end.ending.kind !== 'complete') return end;
    if (testRun && (await this.trainingRows.find(ctx.taskId))?.agentId === null)
      return end;
    const open = (await this.sessionTaskRows.list(ctx.taskId)).filter(
      (task) =>
        task.status !== SessionTaskStatusSchema.enum.completed &&
        (testRun
          ? TEST_RUN_MODEL_TASKS.includes(task.number)
          : !CODE_TASKS.includes(task.number)),
    );
    if (open.length === 0)
      return testRun
        ? {
            ...end,
            ending: {
              ...end.ending,
              report: `${end.ending.report}\n\n${relayNote(ctx.taskId)}`,
            },
          }
        : end;
    ctx.logger.info('trainer reminded of open tasks', {
      agentId: ctx.taskId,
      rootId: ctx.rootId,
      ownerId: ctx.ownerId,
      stepNo: ctx.stepNo,
      openTasks: open.map((task) => task.number),
    });
    return {
      ending: { kind: 'notice', text: openTasksNotice(open) },
      inFlight: end.inFlight,
    };
  }
}

/** The notice of an answer while the model's tasks of the pool are open. */
function openTasksNotice(tasks: readonly SessionTask[]): string {
  return [
    'You cannot finish yet: these tasks of your list are still open:',
    ...tasks.map(taskLine),
    'Do the work they name and mark each completed with task_update; then answer.',
  ].join('\n');
}
