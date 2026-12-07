import {
  AgentMessageKindSchema,
  SessionTaskStatusSchema,
  TEST_RUN_PLAN_REVISIONS_MAX,
  TEST_RUN_TOOLS,
  TRAINER_TOOLS,
  TRY_SCRIPT_TOOL,
  HistoryEventSchema,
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
import type { ToolDeclaration } from '../tools/tool';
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
import { nextTestRunMove, runTestRunStep } from './test-run-step';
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
import type { HistoryEntry } from '../session/history-entries';

const PROPOSE_VERSION_TOOL = TRAINER_TOOLS[5];

/** The reminder after a test run's final plan (design-trainer-dialog.md, KD-2). */
const FINAL_PLAN_NOTICE = `This plan is final (revision ${TEST_RUN_PLAN_REVISIONS_MAX}): create the agent now with create_agent, exactly by this plan.`;

/**
 * The trainer, the `trainer` task type: the root of a training (self-learning design-training.md, KD-1). It is
 * not a chat — no root tools — and not a deep agent — no notepad, no report rule. It works through the pool its
 * start wrote into its task list: it cannot add tasks, and the list rule keeps the pool's set and order and
 * leaves the code tasks to code. While a round's code part runs its steps are code (`trainer-step.ts`,
 * `trainingMove`); a message of the user hands the turn back to its model, which answers or starts a new round
 * with `retrain`. With `testRun` in its task input it runs a test run instead (design-test-run.md, KD-1): its
 * own tools and pool, and the hand-over between the model and code of `test-run-step.ts`; until its agent exists it
 * talks with the user as a chat does (design-trainer-dialog.md, KD-2), and the history a fork inherited reaches
 * its model as one transcript in the data envelope (KD-6).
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
        definition,
        propose,
        listModels,
        TRY_SCRIPT_TOOL,
        ...FILES_AND_CODE,
      ];
    }
    return [...TRAINER_TOOLS, TRY_SCRIPT_TOOL, ...FILES_AND_CODE];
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
        ? super.modelStep(
            ctx,
            session,
            withInheritedTranscript(view),
            turn,
            prelude,
          )
        : runTestRunStep(this, ctx, next, view, prelude);
    }
    const [row, tasks] = await Promise.all([
      this.trainingRows.find(ctx.rootId),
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

  /** A test run's compaction summarizes the inherited history as its model sees it: the transcript. */
  override compactionStep(
    ctx: StepContext,
    session: Session,
    view: SessionHistory,
    turn: TurnTools,
    prelude?: StepPrelude,
  ): Promise<StepResult> {
    return super.compactionStep(
      ctx,
      session,
      this.input.testRun === true ? withInheritedTranscript(view) : view,
      turn,
      prelude,
    );
  }

  /** A user's message starts a new turn, as a chat's does: in a test run (KD-2) and in a training (trainer-continue KD-5). */
  override turnsAfterDelivery(
    turns: number,
    messages: readonly StepMessage[],
  ): number {
    return chatTurns(turns, messages);
  }

  /**
   * In a test run's dialog — no agent yet — an answer without calls waits for the user's message, as a chat's,
   * except after the final plan: then a notice reminds it to create the agent (KD-2). Otherwise its own rule
   * (design-task-list.md «Список тренера»): the model's tasks of the pool still open keep its turn open with a
   * notice naming them; the code tasks are not its to close.
   */
  override async endOfTurn(
    ctx: StepContext,
    answer: TurnAnswer,
  ): Promise<TurnEnd> {
    const testRun = this.input.testRun === true;
    if (testRun) {
      const row = await this.trainingRows.find(ctx.rootId);
      if (row === undefined)
        throw new Error(`Test run ${ctx.rootId} has no training row`);
      if (row.agentId === null)
        return {
          ending:
            row.plan?.revision === TEST_RUN_PLAN_REVISIONS_MAX
              ? { kind: 'notice', text: FINAL_PLAN_NOTICE }
              : { kind: 'wait' },
          inFlight: { unfinished: 0, pending: 0 },
        };
    }
    const end = await super.endOfTurn(ctx, answer);
    if (end.ending.kind !== 'complete') return end;
    const open = (await this.sessionTaskRows.list(ctx.taskId)).filter(
      (task) =>
        task.status !== SessionTaskStatusSchema.enum.completed &&
        (testRun
          ? TEST_RUN_MODEL_TASKS.includes(task.number)
          : !CODE_TASKS.includes(task.number)),
    );
    if (open.length === 0) return end;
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

const RESULT_MAX_CHARS = 2000;
const TRANSCRIPT_MAX_CHARS = 40000;
const CUT_MARK = '[the older part of the history is cut]\n';

function cut(text: string, max: number): string {
  return text.length <= max ? text : `${text.slice(0, max - 1)}…`;
}

/** One inherited entry as transcript lines: the user's messages, the agent's answers and calls, the results. */
function linesOf(entry: HistoryEntry): string[] {
  switch (entry.kind) {
    case 'task':
    case 'user_message':
      return [`User: ${entry.content.text}`];
    case 'model_answer':
      return [
        ...(entry.content.text === '' ? [] : [`Agent: ${entry.content.text}`]),
        ...entry.content.toolCalls.map((call) => `Agent called ${call.tool}.`),
      ];
    case 'tool_result':
      return [
        `Result of ${entry.content.tool} (${entry.content.outcome}): ${cut(entry.content.text ?? '', RESULT_MAX_CHARS)}`,
      ];
    default:
      return [];
  }
}

/**
 * The history the trainer of a forked test run hands its model (create-and-test design-trainer-dialog.md, KD-6):
 * the inherited entries — everything before the `forked` event — replaced by one `compaction` entry with their
 * transcript, so the message builder puts it in the data envelope. Unchanged when the view holds no `forked`
 * event: no fork, or a compaction already covers it.
 */
function withInheritedTranscript(view: SessionHistory): SessionHistory {
  const forked = view.entries.findIndex(
    (entry) =>
      entry.kind === 'event' &&
      entry.content.event === HistoryEventSchema.enum.forked,
  );
  if (forked <= 0) return view;
  const inherited = view.entries.slice(0, forked);
  const full = inherited.flatMap(linesOf).join('\n');
  const summary =
    full.length <= TRANSCRIPT_MAX_CHARS
      ? full
      : CUT_MARK +
        full.slice(full.length - TRANSCRIPT_MAX_CHARS + CUT_MARK.length);
  const last = inherited.at(-1)!;
  return {
    ...view,
    entries: [
      {
        seq: last.seq,
        kind: 'compaction',
        createdAt: last.createdAt,
        content: { summary, throughSeq: last.seq, tailPreviewChars: null },
      },
      ...view.entries.slice(forked),
    ],
  };
}
