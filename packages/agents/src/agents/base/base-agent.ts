import { Inject } from '@nestjs/common';

import {
  AgentMessageKindSchema,
  ToolCallStateSchema,
  type AgentVersion,
  type AttentionEvent,
  type BuiltinKey,
  type ModelChoice,
} from '@overture-os/contracts';
import {
  ConversationsRepository,
  MessagesRepository,
  RuntimeTasksRepository,
} from '@overture-os/db';
import {
  Inbox,
  TaskControl,
  type StepContext,
  type StepResult,
} from '@overture-os/runtime';

import { PluginActionTools } from '../../plugin-actions';
import {
  agentOwner,
  agentTaskInputOf,
  History,
  Sessions,
  type AgentTaskInput,
  type RunStart,
} from '../../session';
import { ACCESS_GATE, RECORD_LIBRARY, type AccessGate } from '../../shared';
import {
  runDefinition,
  type RecordLibrary,
  type RunDefinition,
} from '../../start';
import {
  CallRecords,
  memoryTarget,
  ScriptChanges,
  ToolRunner,
  type Attendance,
  type MemoryTarget,
  type ToolCaller,
} from '../../tools';
import { trainingIdOf } from '../training/mark';

import { loadState, type AgentState } from './agent-state';
import { PromptBlocks } from './prompt-blocks';
import { withoutOldState } from './rules/request-start';
import { hasOtherMessages } from './step/deliver';
import { readParkedCalls } from './step/parked-calls';
import {
  continuationOf,
  preludeOf,
  turnChoiceOf,
  turnVersionOf,
  type StepPlan,
} from './step/prelude';
import { signalAttention, type StepPrelude } from './step/step-common';

const { interrupt, compact } = AgentMessageKindSchema.enum;
const { done } = ToolCallStateSchema.enum;

/** The task an agent is of: the fields of the step's context that never change. */
export type AgentTask = Pick<
  StepContext,
  'taskId' | 'rootId' | 'parentId' | 'ownerId' | 'depth' | 'type' | 'input'
>;

/** What a step works by: the agent's state and what the step found in its messages. */
export interface TurnWork {
  readonly state: AgentState;
  readonly plan: StepPlan;
  readonly prelude: StepPrelude | undefined;
  readonly startedAt: number;
}

/** What the agent's start finds from its session: the run and what follows from it. */
interface Launch {
  readonly run: RunStart;
  readonly definition: RunDefinition;
  readonly caller: ToolCaller;
}

/**
 * The agent of one task for one step.
 * `AgentFactory` builds it anew for every step of the task, of the class it picks by the task, with
 * `ModuleRef.create`: what an agent works with is its own properties, each with its `@Inject` token; there is no
 * constructor. The agent then enters its session by the task's id (`start`) — a new task and one after a restart alike:
 * whoever launched it has written its task and its session — and the factory calls `step`.
 *
 * The object holds what `start` read — the task, its parsed input, the version its session names, the definition and
 * the caller — and the state of its session (`AgentState`): the row, the history the model sees and its calls. The
 * database is the only source of truth: a step only reads the state, and its writes go to the commit. Nothing outlives
 * the step.
 *
 * The class holds what every agent does, whoever answers for it: the session, the messages of a step, a stop, an
 * interrupt and a continuation. What the step then works on is `work`: `ModelAgent` runs the model of the platform and
 * its tools, `CliAgent` a program on the user's computer.
 */
export abstract class BaseAgent {
  /** The session of the agent: its row read as a `Session` and the named transitions of it. */
  @Inject(Sessions) readonly sessions!: Sessions;

  /**
   * The session rows outside `Sessions`: a patch a step built itself, the conversation's granted tools, the chat
   * listing's counts, a trainer's past tasks.
   */
  @Inject(ConversationsRepository)
  readonly conversationRows!: ConversationsRepository;

  /** The session's history as entries. */
  @Inject(History) readonly history!: History;

  /** The reads of the history that give no entry: counts, a subagent's last task, an approved order of steps. */
  @Inject(MessagesRepository) readonly messageRows!: MessagesRepository;

  /** The closings of the step's calls and the full results of direct MCP calls. */
  @Inject(CallRecords) readonly callRecords!: CallRecords;

  /** The tools of the plugins' actions, built from the step's list of the owner's records. */
  @Inject(PluginActionTools)
  readonly pluginActions!: Pick<PluginActionTools, 'toolsOf'>;

  /** The external changes of a background script, told with its end. */
  @Inject(ScriptChanges)
  readonly scriptChanges!: Pick<ScriptChanges, 'after'>;

  /**
   * The catalogue as the owner sees it now, read once on every step: the records the agent is told of and those a call
   * by name finds. An agent's start reads its version from it.
   */
  @Inject(RECORD_LIBRARY) readonly library!: RecordLibrary;

  /** Children of the agent: the end of a turn waits for the unfinished ones; its ancestors mark a training. */
  @Inject(TaskControl) readonly tasks!: Pick<TaskControl, 'get' | 'listTree'>;

  /** `child_finished` notices still pending in the agent's queue (plan Notes 6), and a CLI's notice to its parent. */
  @Inject(Inbox) readonly inbox!: Pick<Inbox, 'listPending' | 'enqueue'>;

  /** The sender of the attention events a step commits. */
  @Inject(RuntimeTasksRepository)
  readonly signals!: Pick<RuntimeTasksRepository, 'notify'>;

  /**
   * The verdict on the session's model, asked once per step: its window and answer limit set the compaction threshold,
   * and the step's model call goes with it. A CLI's turn has no model of the platform and asks only the user's rights.
   */
  @Inject(ACCESS_GATE)
  readonly accessGate!: Pick<AccessGate, 'model' | 'tools'>;

  /**
   * The data of the agent's state a step reads once: the instructions, the turn context, the memory index, the task
   * list; and a tracker task's access level.
   */
  @Inject(PromptBlocks) readonly promptBlocks!: PromptBlocks;

  @Inject(ToolRunner) readonly runner!: ToolRunner;

  /** The task `start` was given; `undefined` until then. */
  private startedTask: AgentTask | undefined = undefined;
  /** The task's input, parsed in `start`. */
  private startedInput: AgentTaskInput | undefined = undefined;
  /** What `start` found; assigned only there. */
  private launch: Launch | undefined = undefined;
  /** The session as `start` read it; `undefined` until then. */
  private state: AgentState | undefined = undefined;

  /** The task the agent is of: the launch context the runtime gave the step. */
  get task(): AgentTask {
    if (this.startedTask === undefined) {
      throw new Error('The agent is used before its start');
    }

    return this.startedTask;
  }

  /** The task's input, parsed: the fields a subagent's answer must have. */
  get input(): AgentTaskInput {
    if (this.startedInput === undefined) {
      throw new Error('The agent is used before its start');
    }

    return this.startedInput;
  }

  /** The run's start: the version, name, team member and model its conversation keeps. */
  get run(): RunStart {
    return this.launched().run;
  }

  /** What the version hands the model. */
  get definition(): RunDefinition {
    return this.launched().definition;
  }

  /** The agent as its tools see it. */
  get caller(): ToolCaller {
    return this.launched().caller;
  }

  /**
   * Takes the task and enters the agent's session by its id, rebuilding the context from it — the one way an
   * object gets ready, for a new task and after a restart alike: the session row and its entries from the last
   * compaction on (`loadState`), the version the row names and the training the task belongs to
   * (`trainingIdOf`). An agent task without a session is a defect: the start throws, and the step
   * fails with `handler_error`.
   */
  async start(task: AgentTask): Promise<void> {
    this.startedTask = task;
    this.startedInput = agentTaskInputOf(task.input);
    const state = await loadState(this, task.taskId);
    const { session } = state;

    const run: RunStart = {
      version: await this.library.version(session.versionId),
      name: session.name,
      subagent: session.origin.subagent,
      model: session.model,
    };

    this.launch = this.launchOf(run, await trainingIdOf(this.tasks, task));
    this.state = state;
  }

  /**
   * The step starts a turn on the saved choice: the session and the run take its model and level,
   * so the call and the children this step starts use them; the prelude writes them into the conversation.
   */
  private adopt(choice: ModelChoice): void {
    const state = this.started();

    this.state = {
      ...state,
      session: { ...state.session, ...choice },
    };

    this.launch = this.launchOf(
      { ...this.run, model: choice.model },
      this.caller.trainingId,
    );
  }

  /**
   * The step starts a turn on another version of the agent's record: the run takes its prompt, servers and agents, and
   * the start of the requests is built anew. The model stays the conversation's, whatever the version names.
   */
  private adoptVersion(version: AgentVersion): void {
    const state = this.started();

    this.state = {
      ...state,
      session: { ...state.session, versionId: version.id },
      entries: withoutOldState(state.entries, null),
      requestStart: null,
    };

    this.launch = this.launchOf(
      { ...this.run, version },
      this.caller.trainingId,
    );
  }

  private started(): AgentState {
    if (this.state === undefined) {
      throw new Error(`Agent ${this.task.taskId} is used before its start`);
    }

    return this.state;
  }

  private launched(): Launch {
    if (this.launch === undefined) {
      throw new Error(`Agent ${this.task.taskId} is used before its start`);
    }

    return this.launch;
  }

  private launchOf(run: RunStart, trainingId: string | null): Launch {
    const definition = this.definitionOf(run);
    return {
      run,
      definition,
      caller: {
        agentId: this.task.taskId,
        ownerId: agentOwner(this.task),
        rootId: this.task.rootId,
        parentId: this.task.parentId,
        root: this.root,
        depth: this.task.depth,
        run,
        servers: definition.servers,
        trainingId,
        ...(this.input.procedureReadOnly === true
          ? { procedureReadOnly: true as const }
          : {}),
        fixedTasks: this.fixedTasks,
        memory: this.memoryOf(run, trainingId !== null),
        payerId: this.payerId,
        attendance: this.attendanceOf(trainingId !== null),
        trackerTaskIds: this.input.trackerTaskIds ?? [],
        listed: [],
        preloadedSkills: [],
        loadedSkills: [],
        candidates: [],
        connectable: [],
        ordinaryTools: new Set(),
      },
    };
  }

  /** What the run's version hands the model (`runDefinition`). */
  protected definitionOf(run: RunStart): RunDefinition {
    return runDefinition(run, this.input.procedureReadOnly === true);
  }

  /** `ToolCaller.memory`: the run's memory with the agent's records (`memoryTarget`). */
  protected memoryOf(run: RunStart, training: boolean): MemoryTarget | null {
    return memoryTarget({
      run,
      ownerId: agentOwner(this.task),
      training,
      agentScope: true,
    });
  }

  /** `ToolCaller.payerId`: the user the task runs for pays for its calls. */
  protected get payerId(): string | null {
    return agentOwner(this.task);
  }

  /**
   * `ToolCaller.attendance` of the agent's own caller: nobody in a training, else the user (a step reads a
   * task's run from what opened the turn).
   */
  protected attendanceOf(training: boolean): Attendance {
    return training ? { kind: 'nobody' } : { kind: 'user' };
  }

  /**
   * Sends an `attention` event about the conversation in the step's commit.
   */
  attention(ctx: StepContext, event: AttentionEvent): Promise<void> {
    return signalAttention(this, ctx, event);
  }

  /** The agent is a conversation's root. */
  protected get root(): boolean {
    return false;
  }

  /**
   * A card holds the whole agent: its step waits for the user's decision.
   */
  get cardHolds(): boolean {
    return true;
  }

  /**
   * The built-in record whose active version the agent goes over to at the start of a turn (`turnVersionOf`); `null` —
   * the version its conversation began with stays.
   */
  get followedRecord(): BuiltinKey | null {
    return null;
  }

  /**
   * The address of a subagent the model reads after its report; `null` — the report stands alone.
   */
  reportPath(_agentId: string): string | null {
    return null;
  }

  /**
   * The agent calls the actions of the plugins its owner turned on: not where nobody attends, a training or a nightly
   * review, nor in a procedure operation that only reads external data.
   */
  get usesPluginActions(): boolean {
    const { attendance, procedureReadOnly } = this.caller;
    return attendance.kind !== 'nobody' && procedureReadOnly !== true;
  }

  /** `ToolCaller.fixedTasks`: `null`, an ordinary list. */
  protected get fixedTasks(): readonly number[] | null {
    return null;
  }

  /**
   * One step of the agent. The state is the one `start` read, on the model and the version the user's message starts
   * its turn with. What the step found in its messages is its plan; a finished agent continues (`continuationOf`), and a
   * stop, an interrupt or a `compact` closes the open calls: the prelude holds what is written of it. Then comes
   * the work of the kind.
   */
  async step(ctx: StepContext): Promise<StepResult> {
    const startedAt = Date.now();
    const before = this.started().session;
    const choice = turnChoiceOf(before, ctx.messages);
    if (choice !== null) this.adopt(choice);

    const ends = {
      continuation: continuationOf({ session: before, messages: ctx.messages }),
      interrupted: ctx.messages.some((message) => message.kind === interrupt),
    };

    const version = await turnVersionOf(this, before, ctx.messages);
    if (version !== null) {
      this.adoptVersion(version);

      ctx.logger.info('turn starts on another version', {
        agentId: ctx.taskId,
        rootId: ctx.rootId,
        ownerId: ctx.ownerId,
        stepNo: ctx.stepNo,
        previousVersionId: before.versionId,
        versionId: version.id,
        versionNumber: version.number,
      });
    }

    const state = this.started();

    const parked = this.cardHolds ? [] : await readParkedCalls(this, ctx);
    const parkedIds = new Set(parked.map(({ call }) => call.callId));

    const plan: StepPlan = {
      ...ends,
      compact: ctx.messages.some((message) => message.kind === compact),
      otherMessages: await hasOtherMessages(this, ctx),
      open: state.calls.filter(
        (call) => call.state !== done && !parkedIds.has(call.callId),
      ),
      parked,
      choice,
      version,
    };

    const prelude = await preludeOf(this, ctx, state.session, plan);

    return this.work(ctx, { state, plan, prelude, startedAt });
  }

  /** What the step does once its messages are read; the prelude is the kind's to write. */
  protected abstract work(
    ctx: StepContext,
    work: TurnWork,
  ): Promise<StepResult>;
}
