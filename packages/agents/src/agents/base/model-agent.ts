import { Inject } from '@nestjs/common';

import {
  ASK_USER_TOOL,
  READ_SKILL_TOOL,
  TASK_LIST_TOOLS,
} from '@overture-os/contracts';
import {
  type StepContext,
  type StepMessage,
  type StepResult,
} from '@overture-os/runtime';

import { ConversationFiles } from '../../files';
import {
  ModelClient,
  outputLimitOf,
  type ModelCallRequest,
  type ModelCallResult,
} from '../../model';
import {
  ConversationNews,
  isDelegated,
  type CallState,
  type ProcedureValue,
  type Session,
} from '../../session';
import {
  ACCESS_AUDIT,
  AGENTS_CONFIG,
  type AccessAudit,
  type AgentsConfig,
  type ModelVerdict,
} from '../../shared';
import {
  chatListing,
  type CatalogueLines,
  type RecordHeader,
} from '../../start';
import {
  RuntimeTools,
  ToolRegistry,
  type AgentTool,
  type SessionTool,
  type ToolDeclaration,
} from '../../tools';
import { TrainingBudget } from '../training/mark';

import { type AgentState, type SessionHistory } from './agent-state';
import { BaseAgent, type TurnWork } from './base-agent';
import { FILES_AND_CODE, OwnTools } from './own-tools';
import { type InstructionBlocks } from './prompt-blocks';
import {
  compactionThreshold,
  historyFacts,
  requestEstimate,
  stepWork,
  type HistoryFacts,
  type StepWork,
} from './rules/compaction-rules';
import { endOfTurn, owesAnswer } from './rules/turn-rules';
import {
  overflowAfterCompaction,
  runCompactionStep,
} from './step/compaction-step';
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
import { isDecided, type ParkedCall } from './step/parked-calls';
import {
  closesOpen,
  interruptWait,
  parkedWait,
  withPrelude,
  type StepPlan,
} from './step/prelude';
import type { ToldActivities } from './step/state-message';
import { type StepPrelude } from './step/step-common';
import {
  readStepRequest,
  stepEntries,
  type StepRequest,
} from './step/step-request';
import { runToolStep } from './step/tool-step';
import { assembleTurnTools, type TurnTools } from './step/turn-tools';

/**
 * What a step with no open call chose its work by: the gate's verdict on the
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
  /** The user asked for the compaction (`compact`): it neither fails the agent nor counts. */
  readonly manual: boolean;
}

/**
 * The open calls the step runs. A stop or an interrupt closes them, but a sent `task` call the tool step closes, from
 * the `child_finished` of its subagents this step delivers.
 */
function callsToRun(plan: StepPlan): readonly CallState[] {
  return closesOpen(plan) ? plan.open.filter(isDelegated) : plan.open;
}

/**
 * An agent the platform runs itself: its step calls the model, runs the tools the model called or compacts the history,
 * each stage in the file of the same name (`model-step.ts`, `tool-step.ts`, `compaction-step.ts`).
 *
 * What a version hands the model — prompt, tools, flags — is data: `runDefinition`. An agent never picks its tools: it
 * declares them (`declaration`), across the three groups: the runtime tools, its own tools and the external tools of
 * the registry. The methods below the stages are the points a kind overrides; their bodies here are the ordinary
 * agent's: it delegates nothing and ends its turn with its own answer.
 */
export abstract class ModelAgent extends BaseAgent {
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

  /**
   * Gets the `access_denied` record of a refused model call, and the `tool_call_refused` record of each MCP call
   * the tool step refuses for its arguments.
   */
  @Inject(ACCESS_AUDIT) readonly audit!: AccessAudit;

  @Inject(ModelClient) readonly modelClient!: Pick<ModelClient, 'call'>;

  /** The spending cap of a training tree, asked before each of its model calls (`callModel`). */
  @Inject(TrainingBudget)
  readonly trainingBudget!: Pick<TrainingBudget, 'ensure'>;

  /** The agent's files: its state lists them, `task` checks the files it hands, the closing of an MCP call saves its images. */
  @Inject(ConversationFiles)
  readonly files!: Pick<
    ConversationFiles,
    'listOfAgent' | 'ofAgent' | 'saveBytes'
  >;

  @Inject(AGENTS_CONFIG)
  protected readonly config!: Pick<AgentsConfig, 'maxDepth'>;

  /** Tells the assistant what happens in a conversation it follows. */
  @Inject(ConversationNews)
  readonly news!: Pick<ConversationNews, 'answered' | 'needsDecision'>;

  /** What the step chose its work by, set by `step` once no call is open; `undefined` until then. */
  private stepCompaction: CompactionInput | undefined = undefined;

  /** What this step chose its work by: the compaction step logs it and counts failures by it. */
  get compaction(): CompactionInput {
    if (this.stepCompaction === undefined) {
      throw new Error(
        'The compaction input is used before the step chose its work',
      );
    }

    return this.stepCompaction;
  }

  /**
   * What the agent declares of its tools, as plain data of its definition: its servers, the tools it names — its
   * version's, its kind's (`kindTools`) and the task-list tools — and whom it may call when the version fixes it (a deep
   * agent's team). The turn's tools are selected by it.
   */
  get declaration(): ToolDeclaration {
    return {
      servers: this.definition.servers,
      tools: [
        ...this.definition.tools,
        ...this.kindTools,
        ...this.taskListTools,
      ],
      root: this.root,
      startable: this.definition.startable,
      listDelegation: this.definition.listDelegation,
      scripts: this.definition.scripts,
    };
  }

  /** Instructions for an execution step; specialized protocols use their own definition unchanged. */
  get executionPrompt(): string {
    return this.definition.prompt;
  }

  /**
   * The one model call of the agent's steps (model step, compaction step, the trainer's judges): a training asks
   * its budget first (`TrainingBudget.ensure`), then `ModelClient.call`.
   */
  async callModel(request: ModelCallRequest): Promise<ModelCallResult> {
    const { trainingId } = this.caller;
    if (trainingId !== null) {
      await this.trainingBudget.ensure({ ...request, trainingId });
    }

    return this.modelClient.call(request);
  }

  /**
   * The organisation's and the task owner's instruction blocks of the agent's state.
   */
  instructionBlocks(ctx: StepContext): Promise<InstructionBlocks> {
    return this.promptBlocks.instructions(ctx);
  }

  /** The activities the model is told of; only `AssistantAgent` leads any. */
  activities(_ctx: StepContext): Promise<ToldActivities | null> {
    return Promise.resolve(null);
  }

  /**
   * What a card of the agent names as the work it is for: the agent's assignment.
   */
  async cardDescription(
    session: Pick<Session, 'description'>,
  ): Promise<string> {
    return session.description;
  }

  /** The task-list tools: every agent declares all four. */
  protected get taskListTools(): readonly string[] {
    return TASK_LIST_TOOLS;
  }

  /**
   * Tools the agent's kind declares beyond its version's: `ask_user`, `read_skill`, and the file tools and `run_code`
   * with the version's scripts (`FILES_AND_CODE`).
   */
  protected get kindTools(): readonly string[] {
    return [ASK_USER_TOOL, READ_SKILL_TOOL, ...FILES_AND_CODE];
  }

  /**
   * The own tools the agent's kind builds itself, beyond the common ones of `OwnTools` (tool-declaration.md):
   * none.
   */
  get kindOwnTools(): readonly AgentTool[] {
    return [];
  }

  /**
   * An interrupt and no other message only closes the calls, and the agent waits. Otherwise, over the tools assembled
   * anew (`assembleTurnTools`): a parked call the user decided on → the tool step of that call alone; other open calls →
   * the tool step; nothing for the model to answer beside parked calls → the agent waits (`parkedWait`); else the turn
   * goes on (`turnStep`).
   */
  protected async work(ctx: StepContext, work: TurnWork): Promise<StepResult> {
    const { state, plan, prelude, startedAt } = work;
    // One decided call per step, so the result of each is committed before the next runs. The prelude closes them on an
    // interrupt; a `compact` goes first, as this step alone has it.
    const decided = closesOpen(plan) ? undefined : plan.parked.find(isDecided);
    // `prelude` is set: an interrupt always writes its event.
    if (plan.interrupted && !plan.otherMessages && prelude !== undefined) {
      return interruptWait(this, ctx, prelude, startedAt);
    }

    const toRun = decided === undefined ? callsToRun(plan) : [decided.call];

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
    ) {
      return parkedWait(this, ctx, prelude, startedAt);
    }

    return this.turnStep(ctx, work);
  }

  /**
   * The step's request is read once (`readStepRequest`): the start, what changed since it and the tools. Then one rule
   * (`stepWork`) chooses by the request estimate with the answer room against the threshold of the session's model, the
   * overflow mark and the history: the compaction step, the model step or the `context_overflow` failure. A `compact`
   * goes to the compaction step without the rule, logged as `manual`.
   */
  private async turnStep(
    ctx: StepContext,
    { state, plan, prelude }: TurnWork,
  ): Promise<StepResult> {
    const { session } = state;
    const turn = await assembleTurnTools(this, ctx);
    const request = await readStepRequest(this, ctx, state, turn);

    // The verdict is asked after the turn's choice is adopted, so the threshold and the answer room are of the
    // model the step calls; asked on every step, so a change holds from the next one.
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

    // The user's `compact` goes to the compaction without the rule: no threshold, no overflow failure.
    const work: StepWork | 'manual' = compaction.manual
      ? 'manual'
      : stepWork({
          estimate,
          threshold: compaction.threshold,
          overflowed: session.overflowed,
          ...compaction.facts,
        });

    // every decision, with what it was taken by; sizes only, never history text.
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
   * The tool step: each open call of the model's last answer in answer order — its check against the
   * turn's tools, the user's confirmation, its run — and the closings in the commit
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

  /** The compaction step: the model summarizes the history it sees (`compaction-step.ts`). */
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
   * The model step: the definition from the version, the turn limit, the request with its start and what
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
   * skills through `chatListing`.
   */
  async catalogueLines(
    ctx: StepContext,
    listed: readonly RecordHeader[],
  ): Promise<CatalogueLines> {
    const skills = listed.filter((header) => header.kind === 'skill');

    const listing = chatListing({
      headers: skills,
      sessionCounts: new Map(),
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

  /** The turn counter after the step's messages are delivered: unchanged. */
  turnsAfterDelivery(turns: number, _messages: readonly StepMessage[]): number {
    return turns;
  }

  /**
   * How the turn ends on an answer without tool calls (`endOfTurn` in `turn-rules.ts`): the agent waits for its
   * unfinished children, is reminded, or completes with its report — its own answer, or what
   * `finalAnswer` names.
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

  /** The kind checks an operation's structured return before closing its call. */
  operationValue(
    _state: AgentState,
    _call: CallState,
    _raw: unknown,
  ): ProcedureValue | undefined {
    return undefined;
  }

  /**
   * The closings of the sent delegated calls this step delivers the outcomes of, asked by the tool step first.
   */
  async closeDelegated(
    _ctx: StepContext,
    _calls: readonly CallState[],
    _state: AgentState,
  ): Promise<CallClosing[]> {
    return [];
  }

  /**
   * Whether a call of this tool is delegated — kept until every other call of the answer is closed — and not
   * run.
   */
  delegates(_tool: Pick<SessionTool, 'kind' | 'name'>): boolean {
    return false;
  }

  /** Checks the delegated calls of one answer together, outside any transaction. */
  async delegate(input: DelegationInput): Promise<Delegation> {
    throw new Error(
      `Agent ${input.caller.agentId} has ${input.calls.length} delegated calls, but its kind delegates none`,
    );
  }

  /**
   * The final subagent rule of the end of a turn; `null` — the agent's own answer ends its run.
   */
  protected async finalAnswer(_ctx: StepContext): Promise<FinalAnswer | null> {
    return null;
  }
}
