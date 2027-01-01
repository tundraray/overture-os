import { Inject } from '@nestjs/common';

import {
  JUDGE_BUILTIN_KEY,
  RunNumbersSchema,
  trainerRunDescription,
  type CheckAnswer,
  type CheckTask,
} from '@overture-os/contracts';
import {
  AgentsRepository,
  DocumentsRepository,
  RuntimeModelCallsRepository,
  TrainingChecksRepository,
  TrainingsRepository,
  type AgentVersionRow,
  type TrainingCheckRow,
  type TrainingRow,
} from '@overture-os/db';
import {
  isFinished,
  type StepContext,
  type StepEffects,
  type StepResult,
  type Task,
} from '@overture-os/runtime';

import { AgentsProviders } from '../../../model';
import { agentOwner } from '../../../session';
import {
  ACCESS_AUDIT,
  ACCESS_GATE,
  AGENTS_CONFIG,
  type AccessAudit,
  type AccessGate,
  type AgentsConfig,
} from '../../../shared';
import {
  auditStartRefusal,
  briefJson,
  MODEL_NOT_CONFIGURED,
  resolveStart,
  type StartDeps,
  type StartRefusal,
  type StartResolution,
} from '../../../start';
import {
  startChild,
  ToolRegistry,
  type StartChildRequest,
} from '../../../tools';
import { BaseAgent, type TurnWork } from '../../base';
import {
  assessmentsOf,
  endedWithout,
  judgeFields,
} from '../assessment/assessment';
import { callSequences } from '../assessment/behaviour-profile';
import { judgeBrief, shownOrder, type JudgedTask } from '../assessment/judge';
import {
  pastRunTree,
  profiledCalls,
  runAnswer,
  runsIn,
} from '../assessment/past-run';
import { readRunProfile } from '../assessment/run-profile';
import { pastTaskIds, reAsksOf } from '../training-reads';

import { checkReport } from './check-report';
import { checkVersionIds } from './comparison';

/** What a step of a check reads once. */
interface CheckInput {
  readonly ctx: StepContext;
  readonly check: TrainingCheckRow;
  readonly training: TrainingRow & { readonly agentId: string };
  /** The checked versions in the order of the answers. */
  readonly versions: readonly AgentVersionRow[];
  readonly tree: readonly Task[];
}

/** A child the step starts for a task: the run of the version at `place`, or the task's judge. */
type Launch = StartChildRequest & {
  readonly callId: string;
  readonly place: number | 'judge';
};

/** A task as the step leaves it, the children it starts and the starts refused. */
interface TaskMove {
  readonly task: CheckTask;
  readonly launches: readonly Launch[];
  readonly refusals: readonly StartRefusal[];
}

const settled = (task: CheckTask): TaskMove => ({
  task,
  launches: [],
  refusals: [],
});

const PAST_UNAVAILABLE = 'The past task is no longer available.';

/**
 * A check of versions: the trainer's background child, whose work is code. It runs each version on each task, hands the
 * answers to one judge per task and ends with the comparison as its report. Each step goes once over the tasks of its
 * row and does all that can be done now; the row is written in the commit that starts the children, so a repeated step
 * starts and assesses nothing twice.
 */
export class VersionCheck extends BaseAgent {
  @Inject(TrainingChecksRepository)
  private readonly checkRows!: TrainingChecksRepository;

  @Inject(TrainingsRepository)
  private readonly trainingRows!: Pick<TrainingsRepository, 'find'>;

  @Inject(AgentsRepository)
  private readonly agentRows!: Pick<AgentsRepository, 'findVersions'>;

  @Inject(DocumentsRepository)
  readonly documentRows!: Pick<
    DocumentsRepository,
    'latestReport' | 'findInNotepad'
  >;

  @Inject(RuntimeModelCallsRepository)
  private readonly modelCallRows!: Pick<
    RuntimeModelCallsRepository,
    'listTasks'
  >;

  @Inject(ACCESS_GATE) private readonly access!: AccessGate;
  @Inject(ACCESS_AUDIT) private readonly audit!: AccessAudit;
  @Inject(AGENTS_CONFIG)
  private readonly config!: Pick<AgentsConfig, 'maxDepth'>;

  @Inject(AgentsProviders)
  private readonly providers!: Pick<AgentsProviders, 'readyConnection'>;

  @Inject(ToolRegistry)
  private readonly registry!: Pick<ToolRegistry, 'declaredMcpTools'>;

  private get startDeps(): StartDeps {
    return {
      library: this.library,
      access: this.access,
      providers: this.providers,
    };
  }

  protected override async work(
    ctx: StepContext,
    { startedAt }: TurnWork,
  ): Promise<StepResult> {
    const input = await this.read(ctx);
    const { check, training } = input;

    const moves = await Promise.all(
      check.tasks.map((_, index) => this.moveOf(input, index)),
    );

    const done = moves.every(
      ({ task }) =>
        task.excluded !== null ||
        task.answers.every((answer) => answer.assessment !== null),
    );

    const commit = async (effects: StepEffects): Promise<void> => {
      const tasks: CheckTask[] = [];

      for (const { task, launches, refusals } of moves) {
        for (const refusal of refusals) {
          await auditStartRefusal(this.audit, refusal);
        }

        tasks.push(await this.startChildren(effects, task, launches));
      }

      await this.checkRows.update(check.id, { tasks });
    };

    ctx.logger.info('version check step', {
      checkId: check.id,
      trainingId: training.id,
      agentId: training.agentId,
      ownerId: ctx.ownerId,
      stepNo: ctx.stepNo,
      tasks: moves.map(({ task, launches, refusals }) => ({
        excluded: task.excluded !== null,
        refused: refusals.map(({ reason }) => reason),
        started: launches.map(({ place }) => place),
        ended: task.answers.filter((answer) => answer.numbers !== null).length,
        assessed: task.answers.filter((answer) => answer.assessment !== null)
          .length,
      })),
      outcome: done ? 'complete' : 'wait',
      durationMs: Date.now() - startedAt,
    });

    if (!done) return { outcome: 'wait', commit };

    return {
      outcome: 'complete',
      result: {
        report: await this.reportOf(
          input,
          moves.map(({ task }) => task),
        ),
        document: null,
      },
      commit,
    };
  }

  private async read(ctx: StepContext): Promise<CheckInput> {
    const check = await this.checkRows.find(ctx.taskId);

    const training =
      check === undefined
        ? undefined
        : await this.trainingRows.find(check.trainingId);

    if (check === undefined || training === undefined) {
      throw new Error(`Check ${ctx.taskId} has no row of its training`);
    }

    const { agentId } = training;
    if (agentId === null) {
      throw new Error(`Training ${training.id} checks no agent`);
    }

    const ids = checkVersionIds(check);

    const [rows, tree] = await Promise.all([
      this.agentRows.findVersions(ids),
      this.tasks.listTree(ctx.rootId, agentOwner(ctx)),
    ]);

    return {
      ctx,
      check,
      training: { ...training, agentId },
      versions: ids.map((id) => rows.find((row) => row.id === id)!),
      tree,
    };
  }

  /** Starts the children of a task and answers the task with their ids. */
  private async startChildren(
    effects: StepEffects,
    task: CheckTask,
    launches: readonly Launch[],
  ): Promise<CheckTask> {
    const answers = [...task.answers];
    let { judgeRunId } = task;

    for (const { place, callId, ...request } of launches) {
      const runId = await startChild(
        { sessions: this.sessions, maxDepth: this.config.maxDepth },
        { effects, caller: this.caller, callId },
        request,
      );

      if (place === 'judge') judgeRunId = runId;
      else answers[place] = { ...answers[place]!, runId };
    }

    return { ...task, answers, judgeRunId };
  }

  /**
   * What the step does about one task: its runs start, or it is excluded; the numbers of the ended runs are written;
   * once all have ended its judge starts, and a finished judge gives the assessments.
   */
  private async moveOf(input: CheckInput, index: number): Promise<TaskMove> {
    const before = input.check.tasks[index]!;
    if (before.excluded !== null) return settled(before);
    if (before.answers.every(({ runId }) => runId === null)) {
      return this.startRuns(input, before, index);
    }

    const task = {
      ...before,
      answers: await Promise.all(
        before.answers.map((answer) => this.endedRun(input, answer)),
      ),
    };

    if (
      task.answers.some(({ numbers }) => numbers === null) ||
      task.answers.every(({ assessment }) => assessment !== null)
    ) {
      return settled(task);
    }

    // The answers without an assessment are the ones the judge sees.
    const shown = shownOrder(index, task.answers.length).filter(
      (place) => task.answers[place]!.assessment === null,
    );

    if (task.judgeRunId === null) {
      return this.startJudge(input, task, index, shown);
    }

    const judge = taskOf(input.tree, task.judgeRunId);
    if (!isFinished(judge.status)) return settled(task);

    const assessments = assessmentsOf(
      judge,
      shown.length,
      task.criteria.length,
    );

    return settled({
      ...task,
      answers: task.answers.map((answer, place) => ({
        ...answer,
        assessment: assessments[shown.indexOf(place)] ?? answer.assessment,
      })),
    });
  }

  /**
   * Starts every version on the task, on behalf of the starter of the training; a past task out of his reach or one
   * refused version leaves the whole task out.
   */
  private async startRuns(
    { ctx, training, versions }: CheckInput,
    task: CheckTask,
    index: number,
  ): Promise<TaskMove> {
    const past = task.pastConversationId;

    if (past !== null && !(await this.pastAvailable(ctx, training, past))) {
      return settled({ ...task, excluded: PAST_UNAVAILABLE });
    }

    const pastModel =
      past === null ? null : ((await this.sessions.get(past))?.model ?? null);

    const prompt =
      past === null
        ? briefJson({ question: task.text!, boundaries: '', result: '' })
        : await this.history.taskText(past);

    const launches: Launch[] = [];

    for (const [place, { id, number, name }] of versions.entries()) {
      const start = await this.versionStart(ctx, id, name, pastModel);
      if (start.kind === 'refused') {
        return {
          task: {
            ...task,
            excluded: `Version ${number} could not start: ${start.reason}.`,
          },
          launches: [],
          refusals: [start],
        };
      }

      launches.push({
        run: start.run,
        prompt,
        description: trainerRunDescription({
          kind: 'run',
          version: number,
          task: index + 1,
        }),
        callId: `run:${index + 1}:${number}`,
        place,
      });
    }

    return { task, launches, refusals: [] };
  }

  /** The start of a version on its own model, else the past run's, else the default chat model. */
  private async versionStart(
    ctx: StepContext,
    versionId: string,
    name: string,
    pastModel: string | null,
  ): Promise<StartResolution> {
    const version = await this.library.version(versionId);

    const model =
      version.content.model ??
      pastModel ??
      (await this.access.defaultChatModel());

    if (model === null) return MODEL_NOT_CONFIGURED;

    return resolveStart(
      {
        ownerId: agentOwner(ctx),
        source: {
          kind: 'restart',
          run: { version, name, subagent: null, model },
        },
        callerModel: null,
      },
      this.startDeps,
    );
  }

  /** The answer with the numbers of its run once it has ended; a run without an answer is assessed at once. */
  private async endedRun(
    { tree }: CheckInput,
    answer: CheckAnswer,
  ): Promise<CheckAnswer> {
    if (answer.runId === null || answer.numbers !== null) return answer;

    const run = taskOf(tree, answer.runId);
    if (!isFinished(run.status)) return answer;

    const profile = await readRunProfile(
      { messages: this.messageRows, modelCalls: this.modelCallRows },
      tree,
      run.taskId,
    );

    const text = run.status === 'completed' ? await runAnswer(this, run) : null;

    return {
      ...answer,
      numbers: RunNumbersSchema.parse({ ...profile, reAsks: 0 }),
      assessment:
        text === null || text.trim() === ''
          ? { kind: 'no_answer', reason: endedWithout('The run', run) }
          : null,
    };
  }

  /** Starts the judge of a task on the answers at `shown`, in this order; a refused one leaves them not assessed. */
  private async startJudge(
    input: CheckInput,
    task: CheckTask,
    index: number,
    shown: readonly number[],
  ): Promise<TaskMove> {
    const { ctx, tree } = input;
    const judged = await this.judgedTask(input, task);

    const unjudged = (reason: string): CheckTask => ({
      ...task,
      answers: task.answers.map((answer) => ({
        ...answer,
        assessment: answer.assessment ?? { kind: 'failed', reason },
      })),
    });

    if (judged === null) return settled(unjudged(PAST_UNAVAILABLE));

    const start = await resolveStart(
      {
        ownerId: agentOwner(ctx),
        source: { kind: 'builtin', builtinKey: JUDGE_BUILTIN_KEY },
        callerModel: null,
      },
      this.startDeps,
    );

    if (start.kind === 'refused') {
      return {
        task: unjudged(`The judge could not start: ${start.reason}.`),
        launches: [],
        refusals: [start],
      };
    }

    const answers = await Promise.all(
      shown.map(async (place) => {
        const runId = task.answers[place]!.runId!;
        return {
          answer: (await runAnswer(this, taskOf(tree, runId)))!,
          calls: JSON.stringify(await runsIn(this, tree, runId)),
        };
      }),
    );

    return {
      task,
      launches: [
        {
          run: start.run,
          prompt: judgeBrief(judged, task.criteria, answers),
          description: trainerRunDescription({
            kind: 'judge',
            task: index + 1,
          }),
          answerFields: judgeFields(shown.length, task.criteria.length),
          callId: `judge:${index + 1}`,
          place: 'judge',
        },
      ],
      refusals: [],
    };
  }

  /** What the answers are to; `null` — the past task is out of the starter's reach now. */
  private async judgedTask(
    { ctx, training }: CheckInput,
    { pastConversationId, text }: CheckTask,
  ): Promise<JudgedTask | null> {
    if (pastConversationId === null) {
      return {
        kind: 'test',
        task: text!,
        description: training.description!,
      };
    }
    if (!(await this.pastAvailable(ctx, training, pastConversationId))) {
      return null;
    }

    const { row, task } = await pastRunTree(
      { conversationRows: this.conversationRows, tasks: this.tasks },
      pastConversationId,
    );

    return {
      kind: 'past',
      task: await this.history.taskText(pastConversationId),
      original: (await runAnswer(this, task)) ?? '',
      reAsks:
        row.parentId === null
          ? []
          : await reAsksOf(this.history, row.parentId, pastConversationId),
    };
  }

  private async pastAvailable(
    ctx: StepContext,
    training: CheckInput['training'],
    conversationId: string,
  ): Promise<boolean> {
    const found = await pastTaskIds(
      {
        conversationRows: this.conversationRows,
        access: this.access,
        registry: this.registry,
      },
      agentOwner(ctx),
      training.agentId,
      { conversationId },
    );

    return found.length > 0;
  }

  private async reportOf(
    { check, training, versions, tree }: CheckInput,
    tasks: readonly CheckTask[],
  ): Promise<string> {
    const checks = await this.checkRows.ofTrainings([training.id]);
    const numbers = versions.map((version) => version.number);

    const calls = await Promise.all(
      tasks
        .flatMap(({ answers }) => answers)
        .flatMap(({ runId }) =>
          runId === null
            ? []
            : [profiledCalls(this.history, { conversation: runId, tree })],
        ),
    );

    return checkReport({
      number: checks.findIndex((each) => each.check.id === check.id) + 1,
      versions: numbers.slice(0, check.versions.length),
      compareWith: numbers[check.versions.length] ?? null,
      tasks,
      tests: training.description !== null,
      sequences: callSequences(calls.flat()),
    });
  }
}

function taskOf(tree: readonly Task[], id: string): Task {
  const task = tree.find((each) => each.taskId === id);
  if (task === undefined) throw new Error(`Run ${id} is not in its tree`);

  return task;
}
