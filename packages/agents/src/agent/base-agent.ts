import {
  AgentMessageKindSchema,
  type AgentVersion,
  ASK_USER_TOOL,
  type AttentionEvent,
  type BuiltinKey,
  type ModelChoice,
  READ_SKILL_TOOL,
  TASK_LIST_TOOLS,
  ToolCallStateSchema,
} from '@overture-os/contracts';
import {
  ConversationsRepository,
  MessagesRepository,
  RuntimeTasksRepository,
} from '@overture-os/db';
import {
  Inbox,
  type StepContext,
  type StepMessage,
  type StepResult,
  TaskControl,
} from '@overture-os/runtime';
import { Inject } from '@nestjs/common';

import type { AccessAudit, AccessGate, ModelVerdict } from '../access-gate';
import {
  ACCESS_AUDIT,
  ACCESS_GATE,
  AGENTS_CONFIG,
  RECORD_LIBRARY,
} from '../agents.tokens';
import { PluginActionTools } from '../apps/plugin-action-tools';
import type { AgentsConfig } from '../config';
import { ConversationFiles } from '../files/conversation-files';
import {
  ModelClient,
  type ModelCallRequest,
  type ModelCallResult,
  outputLimitOf,
} from '../model/model-client';
import { CallRecords } from '../session/call-records';
import { ConversationNews } from '../session/conversation-news';
import { History } from '../session/history';
import type { ProcedureValue } from '../session/history-entries';
import { type RecordLibrary, type RecordHeader } from '../start/record-library';
import {
  type CatalogueLines,
  CHAT_LISTING_BUDGET,
  chatListing,
} from '../start/chat-listing';
import { type CallState, isDelegated } from '../session/call-state';
import {
  type RunDefinition,
  runDefinition,
  type RunStart,
} from '../start/run-definition';
import {
  type AgentTaskInput,
  agentTaskInputOf,
  type Session,
  Sessions,
} from '../session/sessions';
import { RuntimeTools } from '../tools/agents/runtime-tools';
import { memoryTarget } from '../tools/memory/memory-tools';
import type {
  AgentTool,
  Attendance,
  MemoryTarget,
  ToolCaller,
  ToolDeclaration,
} from '../tools/tool';
import { type SessionTool, ToolRegistry } from '../tools/tool-registry';
import { ScriptChanges } from '../tools/run-code/script-changes';
import { ToolRunner } from '../tools/tool-runner';
import { TrainingBudget } from '../training/training-budget';
import { trainingIdOf } from '../training/training-tree';
import {
  type AgentState,
  loadState,
  type SessionHistory,
  agentOwner,
} from './agent-state';
import {
  overflowAfterCompaction,
  runCompactionStep,
} from './step/compaction-step';
import {
  compactionThreshold,
  type HistoryFacts,
  historyFacts,
  requestEstimate,
  type StepWork,
  stepWork,
} from './rules/compaction-rules';
import {
  continuationOf,
  closesOpen,
  interruptWait,
  parkedWait,
  preludeOf,
  type StepPlan,
  turnChoiceOf,
  turnVersionOf,
  withPrelude,
} from './step/prelude';
import { hasOtherMessages } from './step/deliver';
import type {
  CallClosing,
  Delegation,
  DelegationInput,
  FinalAnswer,
} from './step/delegation';
import {
  childrenInFlight,
  runModelStep,
  type TurnAnswer,
  type TurnEnd,
} from './step/model-step';
import {
  isDecided,
  type ParkedCall,
  readParkedCalls,
} from './step/parked-calls';
import type { ToldActivities } from './step/state-message';
import { signalAttention, type StepPrelude } from './step/step-common';
import {
  readStepRequest,
  stepEntries,
  type StepRequest,
} from './step/step-request';
import { runToolStep } from './step/tool-step';
import { assembleTurnTools, type TurnTools } from './step/turn-tools';
import { withoutOldState } from './rules/request-start';
import { endOfTurn, owesAnswer } from './rules/turn-rules';
import { FILES_AND_CODE, OwnTools } from './own-tools';
import { type InstructionBlocks, PromptBlocks } from './prompt-blocks';

const { interrupt, compact } = AgentMessageKindSchema.enum;
const { done } = ToolCallStateSchema.enum;

/** The task an agent is of: the fields of the step's context that never change. */
export type AgentTask = Pick<
  StepContext,
  'taskId' | 'rootId' | 'parentId' | 'ownerId' | 'depth' | 'type' | 'input'
>;

/**
 * What a step with no open call chose its work by (context-compaction KD-1 – KD-3): the gate's verdict on the
 * session's model, which the step's model call goes with, the context window (`null` — the model has none or is
 * refused), the threshold taken from it, the room for the answer, the request estimate with that room, and the
 * facts of the history.
 */
export interface CompactionInput {
  readonly verdict: ModelVerdict;
  readonly window: number | null;
  readonly threshold: number;
  readonly outputRoom: number;
  readonly estimate: number;
  readonly facts: HistoryFacts;
  /** The user asked for the compaction (`compact`): it neither fails the agent nor counts (context-compaction KD-9). */
  readonly manual: boolean;
}

/** What a step with no call to run works by: the agent's state and what the step found in its messages. */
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
  readonly declaration: ToolDeclaration;
}

/**
 * The agent of one task for one step (design-agents.md: C3 `AgentStepHandler`, KD-3, Flow 6; agent-launch.md).
 * `AgentFactory` builds it anew for every step of the task, of the class it picks by the task's type, with
 * `ModuleRef.create`: what an agent works with is its own properties, each with its `@Inject` token — the shared
 * ones here, a kind's extras on its subclass; there is no constructor. The agent then enters its session by the
 * task's id (`start`) — a new task and one after a restart alike: whoever launched it has written its task and its
 * session — and the factory calls `step`; everything a step does is a method here, with its stage in the file of
 * the same name (`tool-step.ts`, `compaction-step.ts`, `model-step.ts`).
 *
 * The object holds what `start` read — the task, its parsed input, the version its session names, the definition,
 * the caller and the declaration — and the state of its session (`AgentState`): the row, the history the model sees
 * and its calls. The database is the only source of truth: a step only reads the state, and its writes go to the
 * commit. Nothing outlives the step: the step's tools (`assembleTurnTools`), the owner's list of records
 * (`stepToolsOf`), the state the model is told (`readStepRequest`) and the children in flight
 * are read on every step.
 *
 * The class is abstract and holds what every agent does. Its seven subclasses, one task type each: `Agent`
 * (`agent.ts`) — an agent's record and a deep agent's subagent; `ChatAgent` (`chat-agent.ts`) — a conversation's
 * root; `AssistantAgent` (`assistant-agent.ts`) — the root of a user's permanent conversation; `DeepAgent`
 * (`deep/deep-agent.ts`); `Trainer` (`training/trainer.ts`) — a training's root; `MemoryReview`
 * (`review/memory-review.ts`) — a nightly review's root; `CliAgent` (`cli/cli-agent.ts`) — an agent whose turns a CLI
 * on the user's computer runs. The methods
 * below the stages are the points they override; their bodies here are the ordinary agent's: it declares the tools of its version, delegates nothing, ends its turn
 * with its own answer. What a version hands the model — prompt, tools, flags —
 * is data: `runDefinition`. An agent never picks its tools: it declares them (`declaration`), across the three groups
 * (tool-declaration.md): the runtime tools, its own tools and the external tools of the registry.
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
  /**
   * The data of the agent's state a step reads once: the instructions, the turn context, the memory index, the task
   * list; and a schedule's access level (step-prompt-block.md).
   */
  @Inject(PromptBlocks) readonly promptBlocks!: PromptBlocks;
  /**
   * The three groups of an agent's tools, assembled on every step (tool-declaration.md): the runtime tools, the
   * agent's own tools and the external tools the registry gives for the task's owner.
   */
  @Inject(RuntimeTools)
  readonly runtimeTools!: Pick<RuntimeTools, 'tools' | 'maxDepth'>;
  @Inject(OwnTools)
  readonly ownTools!: Pick<
    OwnTools,
    'named' | 'reading' | 'files' | 'codeRun' | 'connectServer'
  >;
  @Inject(ToolRegistry) readonly registry!: Pick<ToolRegistry, 'toolsFor'>;
  /** The tools of the plugins' actions, built from the step's list of the owner's records. */
  @Inject(PluginActionTools)
  readonly pluginActions!: Pick<PluginActionTools, 'toolsOf'>;
  @Inject(ToolRunner) readonly runner!: ToolRunner;
  /** The external changes of a background script, told with its end. */
  @Inject(ScriptChanges)
  readonly scriptChanges!: Pick<ScriptChanges, 'after'>;
  /**
   * Gets the `access_denied` record of a refused model call, and the `tool_call_refused` record of each MCP call
   * the tool step refuses for its arguments or as a repeat.
   */
  @Inject(ACCESS_AUDIT) readonly audit!: AccessAudit;
  /**
   * The catalogue as the owner sees it now, read once on every step: the records the agent is told of and those a call
   * by name finds. An agent's start reads its version from it.
   */
  @Inject(RECORD_LIBRARY) readonly library!: RecordLibrary;
  @Inject(ModelClient) readonly modelClient!: Pick<ModelClient, 'call'>;
  /** The spending cap of a training tree, asked before each of its model calls (`callModel`). */
  @Inject(TrainingBudget)
  readonly trainingBudget!: Pick<TrainingBudget, 'ensure'>;
  /** The agent's files: its state lists them (context-compaction KD-6), `task` checks the files it hands (DC-11), the closing of an MCP call saves its images (chat-elements KD-3). */
  @Inject(ConversationFiles)
  readonly files!: Pick<
    ConversationFiles,
    'listOfAgent' | 'ofAgent' | 'saveBytes'
  >;
  /** Children of the agent: the end of a turn waits for the unfinished ones (DC-3); its ancestors mark a training. */
  @Inject(TaskControl) readonly tasks!: Pick<TaskControl, 'get' | 'listTree'>;
  /** `child_finished` notices still pending in the agent's queue (plan Notes 6), and a CLI's notice to its parent. */
  @Inject(Inbox) readonly inbox!: Pick<Inbox, 'listPending' | 'enqueue'>;
  /** The sender of the attention events a step commits (live-feed design-server.md KD-4). */
  @Inject(RuntimeTasksRepository)
  readonly signals!: Pick<RuntimeTasksRepository, 'notify'>;
  /** Tells the assistant what happens in a conversation it follows. */
  @Inject(ConversationNews)
  readonly news!: Pick<ConversationNews, 'answered' | 'needsDecision'>;
  /**
   * The verdict on the session's model, asked once per step: its window and answer limit set the compaction threshold,
   * and the step's model call goes with it. A CLI's turn has no model of the platform and asks only the user's rights.
   */
  @Inject(ACCESS_GATE)
  readonly accessGate!: Pick<AccessGate, 'model' | 'tools'>;
  @Inject(AGENTS_CONFIG)
  protected readonly config!: Pick<AgentsConfig, 'maxDepth'>;

  /** The task `start` was given; `undefined` until then. */
  private startedTask: AgentTask | undefined = undefined;
  /** The task's input, parsed in `start`. */
  private startedInput: AgentTaskInput | undefined = undefined;
  /** What `start` found; assigned only there. */
  private launch: Launch | undefined = undefined;
  /** The session as `start` read it; `undefined` until then. */
  private state: AgentState | undefined = undefined;
  /** What the step chose its work by, set by `step` once no call is open; `undefined` until then. */
  private stepCompaction: CompactionInput | undefined = undefined;

  /** What this step chose its work by (context-compaction KD-1): the compaction step logs it and counts failures by it. */
  get compaction(): CompactionInput {
    if (this.stepCompaction === undefined)
      throw new Error(
        'The compaction input is used before the step chose its work',
      );
    return this.stepCompaction;
  }

  /** The task the agent is of: the launch context the runtime gave the step. */
  get task(): AgentTask {
    if (this.startedTask === undefined)
      throw new Error('The agent is used before its start');
    return this.startedTask;
  }

  /** The task's input, parsed: the fields a subagent's answer must have. */
  get input(): AgentTaskInput {
    if (this.startedInput === undefined)
      throw new Error('The agent is used before its start');
    return this.startedInput;
  }

  /** The run's start: the version, name, team member and model its conversation keeps (KD-8). */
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
   * What the agent declares of its tools, as plain data of its definition: its servers, the tools it names — its
   * version's, its kind's (`kindTools`) and the task-list tools when it keeps a task list, a root always does —
   * and whom it may call when the version fixes it (a deep agent's team). The turn's tools are selected by it.
   */
  get declaration(): ToolDeclaration {
    return this.launched().declaration;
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
   * The step starts a turn on the saved choice (turn-context KD-2): the session and the run take its model and level,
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
    if (this.state === undefined)
      throw new Error(`Agent ${this.task.taskId} is used before its start`);
    return this.state;
  }

  private launched(): Launch {
    if (this.launch === undefined)
      throw new Error(`Agent ${this.task.taskId} is used before its start`);
    return this.launch;
  }

  private launchOf(run: RunStart, trainingId: string | null): Launch {
    const { task } = this;
    const definition = this.definitionOf(run);
    return {
      run,
      definition,
      caller: {
        agentId: task.taskId,
        ownerId: agentOwner(task),
        rootId: task.rootId,
        parentId: task.parentId,
        root: this.root,
        depth: task.depth,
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
        listed: [],
        preloadedSkills: [],
        loadedSkills: [],
        candidates: [],
        connectable: [],
        ordinaryTools: new Set(),
      },
      declaration: {
        servers: definition.servers,
        tools: [...definition.tools, ...this.kindTools, ...this.taskListTools],
        root: this.root,
        startable: definition.startable,
        listDelegation: definition.listDelegation,
        scripts: definition.scripts,
      },
    };
  }

  /** Instructions for an execution step; specialized protocols use their own definition unchanged. */
  get executionPrompt(): string {
    return this.definition.prompt;
  }

  /** What the run's version hands the model (`runDefinition`). Overridden by `MemoryReview`. */
  protected definitionOf(run: RunStart): RunDefinition {
    return runDefinition(run, this.input.procedureReadOnly === true);
  }

  /** `ToolCaller.memory`: the run's memory with the agent's records (`memoryTarget`). Overridden by `MemoryReview`. */
  protected memoryOf(run: RunStart, training: boolean): MemoryTarget | null {
    return memoryTarget({
      run,
      ownerId: agentOwner(this.task),
      training,
      agentScope: true,
    });
  }

  /** `ToolCaller.payerId`: the user the task runs for pays for its calls. Overridden by `MemoryReview`. */
  protected get payerId(): string | null {
    return agentOwner(this.task);
  }

  /**
   * `ToolCaller.attendance` of the agent's own caller: nobody in a training, else the user (a step reads a
   * schedule's run from the root's last message). Overridden by `MemoryReview` and `Trainer`.
   */
  protected attendanceOf(training: boolean): Attendance {
    return training ? { kind: 'nobody' } : { kind: 'user' };
  }

  /**
   * The one model call of the agent's steps (model step, compaction step, the trainer's judges): a training asks
   * its budget first (`TrainingBudget.ensure`), then `ModelClient.call`.
   */
  async callModel(request: ModelCallRequest): Promise<ModelCallResult> {
    const { trainingId } = this.caller;
    if (trainingId !== null)
      await this.trainingBudget.ensure({ ...request, trainingId });
    return this.modelClient.call(request);
  }

  /**
   * The organisation's and the task owner's instruction blocks of the agent's state (agent-guidance KD-4). Overridden
   * by `MemoryReview`, whose agent gets no instructions, and `AssistantAgent`, which adds its name.
   */
  instructionBlocks(ctx: StepContext): Promise<InstructionBlocks> {
    return this.promptBlocks.instructions(ctx);
  }

  /** The activities the model is told of; only `AssistantAgent` leads any. */
  activities(_ctx: StepContext): Promise<ToldActivities | null> {
    return Promise.resolve(null);
  }

  /**
   * Sends an `attention` event about the conversation in the step's commit (live-feed design-server.md KD-4).
   * Overridden by `MemoryReview`, which calls nobody.
   */
  attention(ctx: StepContext, event: AttentionEvent): Promise<void> {
    return signalAttention(this, ctx, event);
  }

  /** The agent is a conversation's root. Overridden by `ChatAgent`. */
  protected get root(): boolean {
    return false;
  }

  /**
   * A card holds the whole agent: its step waits for the user's decision. Overridden by `AssistantAgent`, where a card
   * parks only its own call.
   */
  get cardHolds(): boolean {
    return true;
  }

  /**
   * The built-in record whose active version the agent goes over to at the start of a turn (`turnVersionOf`); `null` —
   * the version its conversation began with stays. Overridden by `AssistantAgent`.
   */
  get followedRecord(): BuiltinKey | null {
    return null;
  }

  /**
   * What a card of the agent names as the work it is for: the agent's assignment. Overridden by `AssistantAgent`.
   */
  async cardDescription(
    session: Pick<Session, 'description'>,
  ): Promise<string> {
    return session.description;
  }

  /**
   * The address of a subagent the model reads after its report; `null` — the report stands alone. Overridden by
   * `AssistantAgent`.
   */
  reportPath(_agentId: string): string | null {
    return null;
  }

  /** The task-list tools: every agent declares all four (design-task-list.md KD-2). Overridden by `Trainer`. */
  protected get taskListTools(): readonly string[] {
    return TASK_LIST_TOOLS;
  }

  /**
   * Tools the agent's kind declares beyond its version's: `ask_user`, `read_skill`, and the file tools and `run_code`
   * with the version's scripts (`FILES_AND_CODE`). Overridden by `ChatAgent`, `Trainer`, which has no `ask_user`,
   * and `MemoryReview`, which has none of them.
   */
  protected get kindTools(): readonly string[] {
    return [ASK_USER_TOOL, READ_SKILL_TOOL, ...FILES_AND_CODE];
  }

  /**
   * The own tools the agent's kind builds itself, beyond the common ones of `OwnTools` (tool-declaration.md):
   * none. Overridden by `DeepAgent` (`task`), `ChatAgent` (`start_trainer`), `Trainer` (`TrainerTools`) and `MemoryReview` (`read_run`).
   */
  get kindOwnTools(): readonly AgentTool[] {
    return [];
  }

  /**
   * The agent calls the actions of the plugins its owner turned on: not where nobody attends, a training or a nightly
   * review, nor in a procedure operation that only reads external data. Overridden by `Trainer`.
   */
  get usesPluginActions(): boolean {
    const { attendance, procedureReadOnly } = this.caller;
    return attendance.kind !== 'nobody' && procedureReadOnly !== true;
  }

  /** `ToolCaller.fixedTasks`: `null`, an ordinary list. Overridden by `Trainer`. */
  protected get fixedTasks(): readonly number[] | null {
    return null;
  }

  /**
   * One step of the agent.
   *
   * 1. The state is the one `start` read before the step, since every agent task has its session from its
   *    creation on (KD-8).
   * 2. A finished agent continues (`continuationOf`): its stop entries and `continued` go first. An `interrupt`
   *    closes the open calls and the decided ones and writes `interrupted`; with no other message the
   *    agent is marked and waits, with one the step goes on to its work.
   * 3. The work, over the tools assembled anew (`assembleTurnTools`): a parked call the user decided on → the tool step
   *    of that call alone; other open calls (`callsToRun`) → the tool step; nothing for the model to answer beside
   *    parked calls → the agent waits (`parkedWait`); otherwise (`turnStep`) the step's request is read once
   *    (`readStepRequest`): the start, what changed since it and the tools; then one rule (`stepWork`) chooses by
   *    the request estimate with the answer room against the threshold of the session's model (its limits, read
   *    here), the overflow mark and the history: the compaction step, the model step (its turn limit check is d3)
   *    or the `context_overflow` failure. A `compact` closes the open calls like a stop and goes to the compaction
   *    step without the rule, logged as `manual` (context-compaction KD-9).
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
    const { session } = state;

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
    const prelude = await preludeOf(this, ctx, session, plan);
    // One decided call per step, so the result of each is committed before the next runs. The prelude closes them on an
    // interrupt; a `compact` goes first, as this step alone has it.
    const decided = closesOpen(plan) ? undefined : plan.parked.find(isDecided);
    // `prelude` is set: an interrupt always writes its event.
    if (this.restsOnInterrupt(plan) && prelude !== undefined) {
      return interruptWait(this, ctx, prelude, startedAt);
    }
    const toRun =
      decided === undefined ? this.callsToRun(plan) : [decided.call];
    if (toRun.length > 0) {
      const turn = await assembleTurnTools(this, ctx);
      // The tool step does not know the prelude: its commit is wrapped so the prelude goes first.
      return withPrelude(
        this,
        ctx,
        await this.toolStep(ctx, state, toRun, turn, plan.parked),
        prelude,
      );
    }
    if (
      !this.cardHolds &&
      !plan.compact &&
      !plan.otherMessages &&
      !owesAnswer(state.entries)
    )
      return parkedWait(this, ctx, prelude, startedAt);
    return this.turnStep(ctx, { state, plan, prelude, startedAt });
  }

  /** An `interrupt` and no other message only closes the calls and waits. Overridden by `CliAgent`. */
  protected restsOnInterrupt(plan: StepPlan): boolean {
    return plan.interrupted && !plan.otherMessages;
  }

  /**
   * The open calls the step runs. A stop or an interrupt closes them, but a sent `task` call the tool step closes, from
   * the `child_finished` of its subagents this step delivers (data-model/design-runtime.md). Overridden by `CliAgent`.
   */
  protected callsToRun(plan: StepPlan): readonly CallState[] {
    return closesOpen(plan) ? plan.open.filter(isDelegated) : plan.open;
  }

  /**
   * What the turn is busy with once the step has no call to run: a compaction or a model call. Overridden by `CliAgent`.
   */
  protected async turnStep(
    ctx: StepContext,
    { state, plan, prelude }: TurnWork,
  ): Promise<StepResult> {
    const { session } = state;
    const turn = await assembleTurnTools(this, ctx);
    const request = await readStepRequest(this, ctx, state, turn);
    // The verdict is asked after the turn's choice is adopted, so the threshold and the answer room are of the
    // model the step calls (context-window KD-5, AC-01.5); asked on every step, so a change holds from the next one.
    // A refused model has no limits here: the step's call ends in the refusal.
    const verdict = await this.accessGate.model(
      this.caller.ownerId,
      session.model,
      this.caller.payerId,
    );
    const window =
      verdict.kind === 'allowed' ? verdict.contextWindowTokens : null;
    const outputRoom = outputLimitOf(verdict);
    const estimate = requestEstimate({
      lastInputTokens: session.lastInputTokens,
      entries: [
        ...(state.forkPrefix?.entries ?? []),
        ...state.entries,
        ...stepEntries(prelude?.entries ?? [], request),
      ],
      start: request.state.start,
      outputRoom,
    });
    const compaction: CompactionInput = {
      verdict,
      window,
      threshold: compactionThreshold(window),
      outputRoom,
      estimate,
      facts: historyFacts(state.entries),
      manual: plan.compact,
    };
    this.stepCompaction = compaction;
    // The user's `compact` goes to the compaction without the rule: no threshold, no overflow failure (KD-9).
    const work: StepWork | 'manual' = compaction.manual
      ? 'manual'
      : stepWork({
          estimate,
          threshold: compaction.threshold,
          overflowed: session.overflowed,
          ...compaction.facts,
        });
    // context-compaction NFR-01: every decision, with what it was taken by; sizes only, never history text.
    ctx.logger.info('compaction decision', {
      agentId: ctx.taskId,
      rootId: ctx.rootId,
      ownerId: ctx.ownerId,
      stepNo: ctx.stepNo,
      model: session.model,
      contextWindowTokens: window,
      lastInputTokens: session.lastInputTokens,
      estimatedTokens: estimate,
      outputRoomTokens: outputRoom,
      compactionThreshold: compaction.threshold,
      overflowed: session.overflowed,
      ...compaction.facts,
      outcome: work,
    });
    // A compaction is written only here, with no call left open but the parked ones, which are read by their
    // cards: the state from the last compaction on relies on it.
    switch (work) {
      case 'overflow':
        return overflowAfterCompaction(
          this,
          ctx,
          session,
          request.delivered,
          prelude,
        );
      case 'manual':
      case 'compaction':
        return this.compactionStep(ctx, session, state, request, prelude);
      case 'model':
        return this.modelStep(ctx, session, state, request, prelude);
    }
  }

  /**
   * The tool step (KD-1): each open call of the model's last answer in answer order — its check against the
   * turn's tools, the repeat rule, the user's confirmation, its run — and the closings in the commit
   * (`tool-step.ts`), with the agent's state: its session, its history and the calls of its entries. `decided` — the
   * user's decision on the one parked call the step runs.
   */
  toolStep(
    ctx: StepContext,
    state: AgentState,
    openCalls: readonly CallState[],
    turn: TurnTools,
    parked?: readonly ParkedCall[],
  ): Promise<StepResult> {
    return runToolStep(this, ctx, state, openCalls, turn, parked);
  }

  /** The compaction step (KD-7): the model summarizes the history it sees (`compaction-step.ts`). */
  compactionStep(
    ctx: StepContext,
    session: Session,
    view: SessionHistory,
    request: StepRequest,
    prelude?: StepPrelude,
  ): Promise<StepResult> {
    return runCompactionStep(this, ctx, session, view, request, prelude);
  }

  /**
   * The model step (KD-1): the definition from the version, the turn limit, the request with its start and what
   * changed since, one model call, the answer entry and the end of the turn (`model-step.ts`).
   */
  modelStep(
    ctx: StepContext,
    session: Session,
    view: SessionHistory,
    request: StepRequest,
    prelude?: StepPrelude,
  ): Promise<StepResult> {
    return runModelStep(this, ctx, session, view, request, prelude);
  }

  /**
   * The records of the owner's list (`listed`, his `listVisible`) the model is told it may start or read: the list's
   * skills through `chatListing` in `CHAT_LISTING_BUDGET`. Overridden by `Agent` and `ChatAgent`.
   */
  async catalogueLines(
    ctx: StepContext,
    listed: readonly RecordHeader[],
  ): Promise<CatalogueLines> {
    const skills = listed.filter((header) => header.kind === 'skill');
    const listing = chatListing({
      headers: skills,
      sessionCounts: new Map(),
      budget: CHAT_LISTING_BUDGET,
    });
    ctx.logger.info('skill catalogue built', {
      agentId: ctx.taskId,
      rootId: ctx.rootId,
      ownerId: ctx.ownerId,
      stepNo: ctx.stepNo,
      listed: skills.length,
      lines: listing.skills.length,
      described: listing.described,
      length: listing.skills.reduce((sum, line) => sum + line.length, 0),
    });
    return listing;
  }

  /** The turn counter after the step's messages are delivered (DC-1): unchanged. Overridden by `ChatAgent`. */
  turnsAfterDelivery(turns: number, _messages: readonly StepMessage[]): number {
    return turns;
  }

  /**
   * How the turn ends on an answer without tool calls (`endOfTurn` in `turn-rules.ts`): the agent waits for its
   * unfinished children, is reminded, or completes with its report — its own answer, or what
   * `finalAnswer` names. Overridden by `ChatAgent`.
   */
  async endOfTurn(ctx: StepContext, answer: TurnAnswer): Promise<TurnEnd> {
    const inFlight = await childrenInFlight(this, ctx);
    const finalAnswer = await this.finalAnswer(ctx);
    const ending = endOfTurn({
      unfinishedChildren: inFlight.unfinished,
      pendingChildNotices: inFlight.pending,
      finalSubagent: finalAnswer?.subagent ?? null,
      finalSubagentReport: finalAnswer?.report ?? null,
      answerFields: answer.answerFields,
      text: answer.text,
      cutOff: answer.cutOff,
    });
    return { ending, inFlight };
  }

  /**
   * The closings of the sent delegated calls this step delivers the outcomes of, asked by the tool step first.
   * Overridden by `DeepAgent`.
   */
  /** The kind checks an operation's structured return before closing its call. */
  operationValue(
    _state: AgentState,
    _call: CallState,
    _raw: unknown,
  ): ProcedureValue | undefined {
    return undefined;
  }

  async closeDelegated(
    _ctx: StepContext,
    _calls: readonly CallState[],
    _state: AgentState,
  ): Promise<CallClosing[]> {
    return [];
  }

  /**
   * Whether a call of this tool is delegated — kept until every other call of the answer is closed — and not
   * run. Overridden by `DeepAgent`.
   */
  delegates(_tool: Pick<SessionTool, 'kind' | 'name'>): boolean {
    return false;
  }

  /** Checks the delegated calls of one answer together, outside any transaction. Overridden by `DeepAgent`. */
  async delegate(input: DelegationInput): Promise<Delegation> {
    throw new Error(
      `Agent ${input.caller.agentId} has ${input.calls.length} delegated calls, but its kind delegates none`,
    );
  }

  /**
   * The final subagent rule of the end of a turn; `null` — the agent's own answer ends its run. Overridden by
   * `DeepAgent`.
   */
  protected async finalAnswer(_ctx: StepContext): Promise<FinalAnswer | null> {
    return null;
  }
}
