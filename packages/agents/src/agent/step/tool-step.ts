import {
  CHILD_FINISHED_KIND,
  ChildFinishedPayloadSchema,
  isCodeRunCall,
  ScheduleAccessSchema,
  ToolCallStateSchema,
  ToolOutcomeSchema,
  type ToolPair,
  ToolRefusalReasonSchema,
  type ToolSource,
} from '@overture-os/contracts';
import {
  type Question,
  RuntimeError,
  type StepContext,
  type StepEffects,
  type StepResult,
} from '@overture-os/runtime';

import { OwnerDisabledError } from '../../access-gate';
import {
  type ActionRefusal,
  checkAction,
  type NamedAction,
  namedAction,
} from '../../apps/action-check';
import { saveCallImages, type SavedImages } from '../../files/call-images';
import {
  type CallState,
  isDelegated,
  requestedName,
} from '../../session/call-state';
import type { HistoryEntry, ToolGrant } from '../../session/history-entries';
import {
  type CallEnding,
  lostEnding,
  procedureStoredResult,
} from '../../session/call-records';
import {
  checkCall,
  isInCommit,
  reportCheck,
  type ResolvedCall,
  toolRefusedEntry,
} from '../../tools/call-check';
import { LOAD_TOOLS_TOOL } from '../../tools/load-tools';
import { startScriptTask } from '../../tools/run-code/code-run-task';
import type { BackgroundExecution, ToolCaller } from '../../tools/tool';
import type { NotSent, ToolExecution } from '../../tools/tool-execution';
import type {
  ConfirmationRequest,
  ConfirmContext,
  ConfirmedSend,
} from '../../tools/tool-runner';
import {
  callTarget,
  callTargetOf,
  isMcp,
  loggedArgsOf,
} from '../../tools/tool-registry';
import { isQuestion } from '../../session/task-tree';
import { agentOwner, type AgentState } from '../agent-state';
import {
  answeredByTheUser,
  ATTENDED_ONLY_REFUSAL,
  callRule,
  type CallRuling,
  type PastCall,
  planRefusal,
  type RepeatDecision,
  repeatMarkText,
  repeatOf,
  repeatRefusalText,
} from '../rules/call-rule';
import { awaitsLoading } from '../rules/request-tools';
import { closedCallsOfTurn, sourcesOfTurn } from '../rules/turn-rules';
import type { BaseAgent } from '../base-agent';
import type { CallClosing, DelegatedCall } from './delegation';
import { entriesOf } from './deliver';
import { askTellingParent } from './wait-notice';
import { attendanceOf, messageMarksOf, toolFactsOf } from './offered-tools';
import {
  type CardDecision,
  decisionOf,
  isDecided,
  type ParkedCall,
} from './parked-calls';
import { refusedResult, stepLogFields } from './step-common';
import { stepToolsOf, type TurnTools } from './turn-tools';

/** The step kind in the step log. */
const STEP_KIND = 'tools';

const { sending, awaiting_confirmation: awaitingConfirmation } =
  ToolCallStateSchema.enum;
const {
  auth_required: authRequired,
  refused,
  rejected,
} = ToolOutcomeSchema.enum;
const { invalid_arguments: invalidArguments, repeated_call: repeatedCall } =
  ToolRefusalReasonSchema.enum;

/** What the model reads for a call of a tool outside the step's tools: the same for an unknown name and a tool without a right. */
const UNAVAILABLE_TOOL_TEXT =
  'This tool is not available to you now, though your tool list may still hold it. ' +
  'Go on without it: call another tool of your list, or load one the platform lists as a tool you may load.';

/** What a refusal for wrong arguments adds when the model called the tool without its schema. */
const LOAD_FIRST_TEXT = `The schema of this tool is not in your tool list now. Load the tool with ${LOAD_TOOLS_TOOL} first, then call it again with the arguments its schema asks for.`;

/** A call as the repeat rule counts it. */
function pastCallOf(call: CallState): PastCall {
  return {
    callId: call.callId,
    tool: call.tool,
    server: call.server,
    args: call.args,
  };
}

/** The decision as the call's records keep it. */
function writtenDecision({ approve, args }: CardDecision) {
  return { approved: approve, ...(args === undefined ? {} : { args }) };
}

/**
 * The user's decision the step delivers (Flow 2): the `child_finished` of an answered question among the
 * step's messages — the answer from its `result`, what was shown from the question's input. Ends of the
 * children in `closedChildren` are a `task` call's, never a question's. A stopped question carries no answer.
 */
async function answerOf(
  agent: Pick<BaseAgent, 'tasks'>,
  ctx: StepContext,
  closedChildren: ReadonlySet<string>,
): Promise<{ decision: CardDecision; questionId: string } | undefined> {
  for (const message of ctx.messages) {
    if (message.kind !== CHILD_FINISHED_KIND) continue;
    const notice = ChildFinishedPayloadSchema.parse(message.payload);
    if (notice.status !== 'completed' || closedChildren.has(notice.taskId))
      continue;
    const task = await agent.tasks.get(notice.taskId, agentOwner(ctx));
    if (!isQuestion(task)) continue;
    return {
      questionId: notice.taskId,
      decision: decisionOf({ input: task.input, result: notice.result }),
    };
  }
  return undefined;
}

/** The ruling on a call and the facts the step logs with it. */
interface RuledCall {
  readonly ruling: CallRuling;
  readonly scheduleId: string | null;
  readonly pair: ToolPair | null;
}

/** The server–tool pair of an MCP tool; `null` for a tool of the platform, which no permission can name. */
function pairOf(resolved: ResolvedCall): ToolPair | null {
  const { server, tool } = callTarget(resolved.tool);
  return server === null ? null : { server, tool };
}

/** The turn was started by a schedule that may only read. */
export const isReadOnlyRun = ({
  attendance,
}: Pick<ToolCaller, 'attendance'>): boolean =>
  attendance.kind === 'schedule' &&
  attendance.access === ScheduleAccessSchema.enum.read;

/** Asks the call rule. */
async function ruleOn(
  agent: Pick<BaseAgent, 'conversationRows'>,
  resolved: ResolvedCall,
  cardKind: string,
): Promise<RuledCall> {
  const { caller } = resolved;
  const pair = pairOf(resolved);
  const { attendance } = caller;
  const conversationPairs =
    attendance.kind === 'user' && pair !== null
      ? await agent.conversationRows.grantedTools(caller.rootId)
      : [];
  return {
    ruling: callRule({
      pair,
      cardKind,
      attendance,
      conversationPairs,
    }),
    scheduleId: attendance.kind === 'schedule' ? attendance.scheduleId : null,
    pair,
  };
}

/** A call asked about before never comes without its decision: the step would ask twice. */
function assertNotAsked(call: CallState, agentId: string): void {
  if (call.state === awaitingConfirmation)
    throw new Error(
      `Call ${call.callId} of agent ${agentId} awaits confirmation, but the step got no decision for it`,
    );
}

/** The call a step asks about and its question (`effects.ask`). */
interface AskedCall {
  readonly call: CallState;
  readonly question: Question;
}

/** How a call the runner ran ends in its `tool_result`. */
export function endingOf(
  execution: ToolExecution,
  startedAt: Date,
  finishedAt: Date,
): CallEnding {
  if (execution.kind === 'refused') {
    return {
      outcome: refused,
      refusalReason: execution.reason,
      refusalDetail: execution.refusalDetail ?? null,
      ...(execution.text === undefined ? {} : { resultText: execution.text }),
      startedAt,
      finishedAt,
    };
  }
  return {
    outcome: execution.outcome,
    resultText: execution.text,
    ...(typeof execution.output === 'string'
      ? { output: execution.output }
      : {}),
    ...(execution.recorded === undefined
      ? {}
      : { recorded: execution.recorded }),
    ...(execution.interruption === undefined
      ? {}
      : { interruption: execution.interruption }),
    ...(execution.childAgentId === undefined
      ? {}
      : { childTaskId: execution.childAgentId }),
    ...(execution.background === undefined ? {} : { background: true }),
    ...(execution.skill === undefined ? {} : { skill: execution.skill }),
    ...(execution.tools === undefined ? {} : { tools: execution.tools }),
    ...(execution.file === undefined ? {} : { file: execution.file }),
    ...(execution.resourceUri === undefined
      ? {}
      : { resourceUri: execution.resourceUri }),
    ...(execution.app === undefined ? {} : { app: execution.app }),
    startedAt,
    finishedAt,
  };
}

/**
 * A call's ending with the images its closing saved (chat-elements KD-3): the first saved one is its `file`, and a line
 * about each image follows the server's text; `undefined` — the call brought none.
 */
function withImages(
  ending: CallEnding,
  images: SavedImages | undefined,
): CallEnding {
  if (images === undefined) return ending;
  return {
    ...appended(ending, images.lines.join('\n')),
    ...(images.file === null ? {} : { file: images.file }),
  };
}

/** The ending with `addition` after its result text, a blank line between them. */
function appended(ending: CallEnding, addition: string): CallEnding {
  const text = ending.resultText ?? '';
  return {
    ...ending,
    resultText: text === '' ? addition : `${text}\n\n${addition}`,
  };
}

/** Runs the closings in call order, each appending its `tool_result`, and returns the appended entries. */
async function closeAll(
  closings: readonly CallClosing[],
  effects: StepEffects,
): Promise<HistoryEntry[]> {
  const results: HistoryEntry[] = [];
  for (const closing of closings) {
    const closed = await closing(effects);
    if (closed !== undefined) results.push(closed);
  }
  return results;
}

/**
 * The commit of the step: the closings in call order, each with its `tool_result`, then the question of the
 * call the step asks about (`asked`: `effects.ask` and the call's `tool_confirmation` with the question's id) or
 * the start of the accepted delegated calls (`opening`), with a subagent's first open question its `child_waiting` to
 * the parent (KD-6), then the entries of the messages the step delivers
 * (KD-1: a message stands after the results of its answer), without the ends of the children whose `task` calls
 * this step closes and of the question it answers.
 */
function commitOf(
  agent: Pick<
    BaseAgent,
    | 'history'
    | 'sessions'
    | 'messageRows'
    | 'tasks'
    | 'scriptChanges'
    | 'attention'
    | 'news'
    | 'cardHolds'
  >,
  ctx: StepContext,
  closings: readonly CallClosing[],
  closedChildren: ReadonlySet<string>,
  asked?: AskedCall,
  opening?: (effects: StepEffects) => Promise<void>,
): NonNullable<StepResult['commit']> {
  return async (effects) => {
    await closeAll(closings, effects);
    await opening?.(effects);
    const questionId =
      asked === undefined
        ? undefined
        : await askTellingParent(agent, ctx, {
            kind: asked.question.kind,
            ask: () => effects.ask(asked.question),
            enqueue: (message) => effects.enqueue(message),
          });
    await agent.history.append(ctx.taskId, [
      ...(asked === undefined || questionId === undefined
        ? []
        : [
            {
              kind: 'tool_confirmation' as const,
              content: {
                callId: asked.call.callId,
                questionId,
                ...(agent.cardHolds ? {} : { parked: true as const }),
              },
            },
          ]),
      ...(await entriesOf(agent, ctx, closedChildren)),
    ]);
    // A question in any agent of the tree opens a decision of the root conversation (live-feed KD-4).
    if (questionId === undefined) return;
    await agent.attention(ctx, 'decision');
    await agent.news.needsDecision({
      rootId: ctx.rootId,
      ownerId: agentOwner(ctx),
    });
  };
}

/**
 * The tool step of an agent, called by `BaseAgent.toolStep`: runs the open calls of the model's last answer, in answer
 * order. `openCalls` are the agent's calls without a result; `turn` — the tools of the agent's turn, the only ones a call
 * runs from, with the scripts of the step's loaded skills; `parked` — the agent's parked calls.
 *
 * - What differs between the kinds of agents are the agent's methods: `delegates`, `delegate` and `closeDelegated` for
 *   the calls that start subagents, `cardHolds` for what a card stops.
 * - A sent delegated call is closed first, from the `child_finished` of its subagents this step delivers.
 * - A call in `sending` — its intent is written and it has no result — is never sent again: it closes `unknown`, a code
 *   run `interrupted`.
 * - A call of a plugin's action is decided whole by `checkAction`: refused or run, never asked about.
 * - Every other call goes through the check of its tool and arguments, the repeat rule, plan mode, its tool's `review`
 *   and the call rule. It is refused with a text the model reads, sent, or put before the user.
 * - A card ends the step. Where it holds the agent the outcome is `wait`, and the answer comes as the question's
 *   `child_finished`; otherwise it is `continue`, and a later step gets the decided call alone, its decision in `parked`.
 * - A decided call has its rights and arguments checked again; the rules before the card are not asked twice.
 * - A sent call and a code run end the step after them, so the result is committed before anything else runs. An
 *   `in_commit` call runs in the commit, in a savepoint with its closing.
 * - The delegated calls the check lets through start together once every other call of the answer is closed.
 * - A tool that throws ends its call `tool_error`, and the step goes on; a disabled owner and a broken rule of the runtime
 *   end the step.
 * - The signal aborted around a call: the step throws the abort's reason, because a committed `continue` would lose the
 *   step's messages. An intent fenced without an abort is `continue` without writes.
 */
export async function runToolStep(
  agent: BaseAgent,
  ctx: StepContext,
  state: AgentState,
  openCalls: readonly CallState[],
  turn: TurnTools,
  parked: readonly ParkedCall[] = [],
): Promise<StepResult> {
  const { runner, audit } = agent;
  const { session } = state;
  const stepStartedAt = Date.now();
  const abandon = (why: string): StepResult => {
    ctx.logger.info('tool step abandoned without writes', {
      stepKind: STEP_KIND,
      agentId: ctx.taskId,
      stepNo: ctx.stepNo,
      reason: why,
      signalReason: ctx.signal.aborted ? String(ctx.signal.reason) : null,
      durationMs: Date.now() - stepStartedAt,
    });
    ctx.signal.throwIfAborted();
    return { outcome: 'continue' };
  };

  // The turn's tools and the scripts of the step's loaded skills: a script of a skill no longer loaded is
  // `tool_not_in_definition`.
  const {
    tools: sessionTools,
    listed,
    candidates,
    skills,
    projectOpen,
  } = await stepToolsOf(agent, ctx, turn, state);
  // The parked call the user has decided on, when this step is of that call alone.
  const decided = parked
    .filter(isDecided)
    .find(({ call }) => openCalls.some(({ callId }) => callId === call.callId));
  // Straight from the table: the call rule and the tools read the schedule's permission from the caller of this step,
  // plan mode rules the calls below;
  // `read_skill` and a start by name read the step's list, `load_tools` the candidates, `connect_server` the servers the
  // state lists. Of the start of the request the step takes only the names no call opens; a script step of a procedure
  // may run before the first request has one.
  const { planMode } = await messageMarksOf(agent, ctx, []);
  const caller: ToolCaller = {
    ...agent.caller,
    attendance:
      decided === undefined
        ? await attendanceOf(agent, ctx, [])
        : { kind: 'user' },
    listed,
    preloadedSkills: skills.preloaded,
    loadedSkills: skills.loaded,
    candidates,
    connectable: turn.connectable,
    ordinaryTools: new Set(
      (state.requestStart?.tools ?? []).flatMap(({ name, loaded }) =>
        loaded ? [] : [name],
      ),
    ),
  };
  /** The servers a direct call of this step ended `auth_required` on. */
  const authRequiredServers = new Set<string>();
  // The step as the runner's outside calls see it.
  const stepContext: Omit<ConfirmContext, 'toEnd'> = {
    taskId: ctx.taskId,
    signal: ctx.signal,
    logger: ctx.logger,
    deadline: ctx.deadline,
    // What the cards of this step name.
    description: await agent.cardDescription(session),
    guard: (work) => ctx.guard(work),
    yieldSlot: () => ctx.yieldSlot(),
    authRequiredServers,
    signInHolds: agent.cardHolds,
  };
  const argsOf = (call: CallState): unknown =>
    loggedArgsOf(sessionTools, { name: requestedName(call), args: call.args });
  const closings: CallClosing[] = [];
  // Every sent delegated call closes in this step: its subagents' ends reach the model through its result.
  const closedChildren = new Set(
    openCalls.flatMap((call) => call.delegation?.taskIds ?? []),
  );
  // A decision on a parked call is read from its card, whichever step the end of its question comes to.
  const answered = agent.cardHolds
    ? await answerOf(agent, ctx, closedChildren)
    : undefined;
  const decision = decided?.decision ?? answered?.decision;
  const decisionOn = (call: CallState): CardDecision | undefined =>
    decision?.callId === call.callId ? decision : undefined;
  // The answered question's end is read here, not reported to the model.
  if (answered !== undefined) closedChildren.add(answered.questionId);
  // The repeat rule's past: the closed calls of the turn, then each call of this step it lets through.
  const past: PastCall[] = closedCallsOfTurn(state).map((closed) => ({
    ...pastCallOf(closed),
    outcome: closed.result.outcome,
  }));
  // The repeat mark of a call, by its id: appended to its result's text however it ends, never to `stored` (KD-1).
  const marks = new Map<string, string>();
  const marked = (call: CallState, ending: CallEnding): CallEnding => {
    const mark = marks.get(call.callId);
    return mark === undefined ? ending : appended(ending, mark);
  };
  // The numbered sources of the turn so far (KD-2): those of its results, then each call of this step adds its
  // own right after it ran, in call order. Numbered here, before the commit, which may repeat whole.
  let turnSources = sourcesOfTurn(state.entries);
  const numbered = (
    execution: ToolExecution | BackgroundExecution,
  ): readonly ToolSource[] => {
    if (execution.kind !== 'done' || execution.links === undefined) return [];
    const sources = execution.links.map((link, index) => ({
      number: turnSources + index + 1,
      ...link,
    }));
    turnSources += sources.length;
    return sources;
  };
  const close =
    (
      call: CallState,
      ending: CallEnding,
      userDecision?: CardDecision,
    ): CallClosing =>
    () =>
      agent.callRecords.close(
        caller,
        call,
        marked(call, ending),
        userDecision && writtenDecision(userDecision),
      );
  /**
   * Closes a call the runner ran and stores its full result (`stored`) in the same transaction. A refusal, an error, a
   * transport failure and a code run whose result reached the model whole carry none and get no row.
   */
  const closeExecuted = async (
    call: CallState,
    run: {
      readonly execution: ToolExecution;
      /** The call's sources, numbered before the commit. */
      readonly sources: readonly ToolSource[];
      readonly startedAt: Date;
      readonly finishedAt: Date;
    },
    // The user's decision on a confirmed call, written with the result unless the intent wrote it.
    userDecision?: CardDecision,
  ): Promise<HistoryEntry | undefined> => {
    const { execution } = run;
    const procedureValue =
      execution.kind === 'done' &&
      (execution.outcome === 'success' || execution.outcome === 'empty')
        ? agent.operationValue(state, call, execution.fullResult?.value)
        : undefined;
    const ending = withImages(
      endingOf(execution, run.startedAt, run.finishedAt),
      execution.kind === 'done' && execution.images?.length
        ? await saveCallImages(
            agent.files,
            {
              ownerId: caller.ownerId,
              agentId: caller.agentId,
              callId: call.callId,
              tool: call.tool,
              images: execution.images,
            },
            ctx.logger,
          )
        : undefined,
    );
    const closed = await agent.callRecords.close(
      caller,
      call,
      marked(call, {
        ...ending,
        sources: run.sources,
        ...(procedureValue === undefined ? {} : { procedureValue }),
      }),
      userDecision && writtenDecision(userDecision),
    );
    if (closed !== undefined && execution.kind === 'done') {
      const stored = procedureStoredResult(procedureValue, execution.stored);
      if (stored !== undefined)
        await agent.callRecords.storeResult(ctx.taskId, call.callId, stored);
    }
    return closed;
  };
  /** Closes a call that ran outside the commit; a script that goes on in the background starts its task first. */
  const closeOutside =
    (
      call: CallState,
      run: Omit<Parameters<typeof closeExecuted>[1], 'execution'> & {
        readonly execution: ToolExecution | BackgroundExecution;
      },
      userDecision?: CardDecision,
    ): CallClosing =>
    async (effects) => {
      const execution =
        run.execution.kind === 'background'
          ? await startScriptTask(effects, run.execution)
          : run.execution;
      return closeExecuted(call, { ...run, execution }, userDecision);
    };
  /**
   * Runs an in-commit tool and closes its call in a savepoint of the commit (data-model KD-6): a tool that
   * throws rolls back only its own writes and what it did through the effects (`effects.savepoint`), and its
   * call is closed `tool_error` with the error's text. An error after which the transaction cannot go on is
   * thrown by the savepoint, so the commit repeats whole; a
   * `RuntimeError` and a disabled owner are thrown and still end the step; a broken rule of the effects is
   * kept by the runtime, which fails the commit with `invalid_step_result` after it.
   */
  const closeInCommit =
    (
      call: CallState,
      resolved: ResolvedCall,
      run: (effects: StepEffects) => Promise<ToolExecution | NotSent>,
      userDecision?: CardDecision,
    ): CallClosing =>
    async (effects) => {
      const startedAt = new Date();
      const attempt = await effects.savepoint(async () => {
        const execution = await run(effects);
        if (execution.kind === 'not_sent') return undefined;
        // An in-commit tool is never an MCP call: it has no links to number.
        return closeExecuted(
          call,
          { execution, sources: [], startedAt, finishedAt: new Date() },
          userDecision,
        );
      });
      if (attempt.ok) return attempt.value;
      const { error } = attempt;
      if (error instanceof RuntimeError || error instanceof OwnerDisabledError)
        throw error;
      return closeExecuted(
        call,
        {
          execution: runner.toolError(resolved, error, ctx.logger),
          sources: [],
          startedAt,
          finishedAt: new Date(),
        },
        userDecision,
      );
    };
  const done = (): StepResult => {
    ctx.logger.info(
      'agent step finished',
      stepLogFields(ctx, STEP_KIND, stepStartedAt, 'continue', {
        calls: closings.length,
      }),
    );
    return {
      outcome: 'continue',
      commit: commitOf(agent, ctx, closings, closedChildren),
    };
  };
  /** The agent fails with `owner_disabled`: the calls that ran are closed, the rest never start (KD-5). */
  const ownerDisabled = (): Promise<StepResult> =>
    refusedResult({
      agent,
      ctx,
      stepKind: STEP_KIND,
      startedAt: stepStartedAt,
      model: session.model,
      refusal: { kind: 'refused', reason: 'owner_disabled' },
      audit,
      writeEntries: async (effects) => {
        await closeAll(closings, effects);
        return entriesOf(agent, ctx, closedChildren);
      },
      patch: {},
    });

  // Sent delegated calls close in this step from the ends of their subagents it delivers, before any other call
  // runs, like the calls in `sending` below.
  const delegatedOpen = openCalls.filter(isDelegated);
  closings.push(...(await agent.closeDelegated(ctx, delegatedOpen, state)));

  // Before any other call runs, so a disabled owner's exit (`ownerDisabled`) closes them too: a call left in
  // `sending` precedes every other open call of its answer.
  for (const call of openCalls) {
    if (call.state !== sending || isDelegated(call)) continue;
    // The intent is written and no result came back: the call may have reached its server, the script may have run.
    const ending = lostEnding(call, 'restarted');
    ctx.logger.warn('tool call in sending without a result closed', {
      callId: call.callId,
      tool: call.tool,
      server: call.server,
      args: argsOf(call),
      outcome: ending.outcome,
      reason: ctx.resumedAfterLoss
        ? 'resumed_after_loss'
        : 'sending_without_loss',
    });
    closings.push(close(call, ending));
  }

  /** The delegated calls the check let through, run together after every other call of the answer (KD-4). */
  const delegatedCalls: DelegatedCall[] = [];

  /**
   * The delegated calls of the answer, checked together by the agent once every other call is closed (KD-4):
   * a refusal is closed with its text; the accepted ones start in the commit, and the step waits for them.
   */
  const delegate = async (): Promise<StepResult> => {
    const delegation = await agent.delegate({
      ctx,
      caller,
      calls: delegatedCalls,
      loggedArgs: argsOf,
    });
    for (const { call, ending } of delegation.refused)
      closings.push(close(call, ending));
    if (delegation.open === null) return done();
    const outcome = delegation.outcome ?? 'wait';
    ctx.logger.info(
      'agent step finished',
      stepLogFields(ctx, STEP_KIND, stepStartedAt, outcome, {
        calls: closings.length,
        delegations: delegation.accepted,
      }),
    );
    return {
      outcome,
      commit: commitOf(
        agent,
        ctx,
        closings,
        closedChildren,
        undefined,
        delegation.open,
      ),
    };
  };

  /** Closes the call `refused`, with the user's decision if he gave one; the model reads why from the result's text. */
  const refuse = (
    call: CallState,
    { reason, text }: Omit<ActionRefusal, 'kind'>,
  ): void => {
    ctx.logger.info('tool call refused', {
      callId: call.callId,
      tool: call.tool,
      server: call.server,
      args: argsOf(call),
      outcome: refused,
      reason,
      durationMs: 0,
    });
    // The arguments of a procedure's operation come from the skill, not from the model.
    const loadFirst =
      reason === invalidArguments &&
      call.origin.kind === 'model' &&
      awaitsLoading(requestedName(call), {
        candidates,
        start: state.requestStart,
        entries: state.entries,
      });
    closings.push(
      close(
        call,
        {
          outcome: refused,
          refusalReason: reason,
          resultText: loadFirst ? `${text}\n${LOAD_FIRST_TEXT}` : text,
        },
        decisionOn(call),
      ),
    );
  };

  /** The call the repeat rule let through counts for the next ones; a second same one gets the mark. */
  const countRepeat = (
    call: CallState,
    repeat: Exclude<RepeatDecision, { kind: 'refuse' }>,
  ): void => {
    past.push(pastCallOf(call));
    if (repeat.kind === 'run') return;
    ctx.logger.info('tool call repeated', {
      callId: call.callId,
      tool: call.tool,
      server: call.server,
      sameCallIds: repeat.callIds,
    });
    marks.set(call.callId, repeatMarkText(repeat.callIds));
  };

  /** Ends the step with a card about the call: the ready results are committed. */
  const askUser = (
    call: CallState,
    { kind, payload }: ConfirmationRequest,
  ): StepResult => {
    const outcome = agent.cardHolds ? 'wait' : 'continue';
    ctx.logger.info('tool call awaits confirmation', {
      callId: call.callId,
      tool: call.tool,
      server: call.server,
      args: argsOf(call),
      card: kind,
      outcome: null,
      reason: 'awaiting_confirmation',
    });
    ctx.logger.info(
      'agent step finished',
      stepLogFields(ctx, STEP_KIND, stepStartedAt, outcome, {
        calls: closings.length,
        asked: call.callId,
      }),
    );
    return {
      outcome,
      commit: commitOf(agent, ctx, closings, closedChildren, {
        call,
        question: { kind, payload },
      }),
    };
  };

  const rejectByUser = (call: CallState, { comment }: CardDecision): void => {
    ctx.logger.info('tool call rejected by the user', {
      callId: call.callId,
      tool: call.tool,
      server: call.server,
      args: argsOf(call),
      outcome: rejected,
      reason: 'rejected',
      durationMs: 0,
    });
    closings.push(() =>
      agent.callRecords.close(
        caller,
        call,
        marked(call, {
          outcome: rejected,
          ...(comment === undefined ? {} : { resultText: comment }),
        }),
        { approved: false },
      ),
    );
  };

  /** Sends the call the user approved on its card. */
  const sendApproved = (
    resolved: ResolvedCall,
    callContext: ConfirmContext,
    approved: CardDecision,
  ): Promise<ConfirmedSend> =>
    // The answer «allow in this conversation» has already allowed the pair: the call only carries the grant.
    runner.sendConfirmed(resolved, callContext, {
      editedArgs: approved.args,
      confirmed: approved.confirmed,
      ...(approved.answers === undefined ? {} : { answers: approved.answers }),
      ...(approved.allowInConversation
        ? { grant: { kind: 'conversation' } }
        : {}),
    });

  /**
   * Ends the step after a call sent by a decision or a permission: its result is committed before anything else runs.
   * `undefined` — the call was refused, so nothing was done and the rest of the answer goes on.
   */
  const closeSent = (
    call: CallState,
    resolved: ResolvedCall,
    send: ConfirmedSend,
    startedAt: Date,
    userDecision?: CardDecision,
  ): StepResult | undefined => {
    if (send.kind === 'not_sent') {
      if (send.reason === 'fenced') return abandon('intent fenced');
      // The call is no longer awaiting: nothing is sent; what is ready is committed.
      return done();
    }
    if (send.kind === 'in_commit') {
      closings.push(closeInCommit(call, resolved, send.commit, userDecision));
      return done();
    }
    const { execution } = send;
    if (execution.kind === 'aborted')
      return abandon('signal aborted during the confirmed call');
    closings.push(
      closeOutside(
        call,
        {
          execution,
          sources: numbered(execution),
          startedAt,
          finishedAt: new Date(),
        },
        userDecision,
      ),
    );
    return execution.kind === 'refused' ? undefined : done();
  };

  /** Runs a call that needs no decision outside the commit; answers the step's end when nothing may run after it. */
  const runUnasked = async (
    call: CallState,
    resolved: ResolvedCall,
    callContext: ConfirmContext,
  ): Promise<StepResult | undefined> => {
    const startedAt = new Date();
    const execution = await runner.runOutside(resolved, callContext);
    if (execution.kind === 'aborted')
      return abandon('signal aborted during the call');
    // A call sent by a decision or a permission ends the step, so only the calls run here have calls after them.
    if (
      isMcp(resolved.tool) &&
      execution.kind === 'done' &&
      execution.outcome === authRequired
    )
      authRequiredServers.add(resolved.tool.mcp.server);
    const finishedAt = new Date();
    const sources = numbered(execution);
    closings.push(
      closeOutside(call, { execution, sources, startedAt, finishedAt }),
    );
    // The end of a code run is committed at once: a step lost on a later call would lose it.
    return isCodeRunCall(call.tool, call.server) ? done() : undefined;
  };

  /**
   * A call of a plugin's action: `checkAction` decides it whole. A changing one leaves its intent before it goes out, so
   * it is never sent again, and ends the step.
   */
  const runAction = async (
    call: CallState,
    { tool }: NamedAction,
    callContext: ConfirmContext,
  ): Promise<StepResult | undefined> => {
    const repeat = repeatOf({ call, past });
    const verdict = checkAction({
      tool,
      projectOpen,
      args: call.args,
      source: {
        kind: 'model',
        readOnlyRun: isReadOnlyRun(caller),
        repeat,
        planMode,
      },
    });
    if (verdict.kind === 'refuse') {
      refuse(call, verdict);
      return undefined;
    }
    if (repeat.kind !== 'refuse') countRepeat(call, repeat);
    const resolved: ResolvedCall = {
      callId: call.callId,
      tool: verdict.tool,
      args: verdict.args,
      caller,
    };
    if (!verdict.tool.action.declared.changes)
      return runUnasked(call, resolved, callContext);
    const startedAt = new Date();
    return closeSent(
      call,
      resolved,
      await runner.sendUnasked(resolved, callContext, undefined),
      startedAt,
    );
  };

  /** The rules a call passes before its card: `true` — one of them refused it. */
  const refusedBeforeCard = async (
    call: CallState,
    resolved: ResolvedCall,
    needsCard: boolean,
  ): Promise<boolean> => {
    // After the check and before any confirmation: a third same call is never offered to the user (KD-5).
    const repeat = repeatOf({ call, past });
    if (repeat.kind === 'refuse') {
      const { server, tool } = callTarget(resolved.tool);
      if (server !== null)
        await audit(
          toolRefusedEntry(session.ownerId, server, tool, repeatedCall),
        );
      refuse(call, {
        reason: repeatedCall,
        text: repeatRefusalText(repeat.callIds),
      });
      return true;
    }
    countRepeat(call, repeat);

    // Plan mode: a changing call waits for the approved order of steps, and the order is proposed only in it. An
    // approved `propose_steps` passes: plan mode lasts until its result is written.
    const planRefused = planRefusal({
      ...toolFactsOf(resolved.tool),
      planMode,
      needsCard,
    });
    if (planRefused !== null) {
      ctx.logger.info('tool call refused by the plan mode rule', {
        callId: call.callId,
        agentId: ctx.taskId,
        rootId: caller.rootId,
        tool: call.tool,
        server: call.server,
        planMode,
        reason: planRefused.reason,
      });
      refuse(call, planRefused);
      return true;
    }

    // A tool of the user's own turn in a schedule's run: it builds no card, so the call rule never sees it.
    if (
      caller.attendance.kind === 'schedule' &&
      !isMcp(resolved.tool) &&
      resolved.tool.tool.attendedOnly === true
    ) {
      ctx.logger.info('tool call refused: only the user makes it', {
        callId: call.callId,
        agentId: ctx.taskId,
        rootId: caller.rootId,
        scheduleId: caller.attendance.scheduleId,
        tool: call.tool,
      });
      refuse(call, ATTENDED_ONLY_REFUSAL);
      return true;
    }
    return false;
  };

  /** Asks for the card of a call nobody has decided on, and sends the call when a training or a permission stands for it. */
  const askOrSend = async (
    call: CallState,
    resolved: ResolvedCall,
    callContext: ConfirmContext,
    trainingUnasked: boolean,
  ): Promise<StepResult | undefined> => {
    assertNotAsked(call, ctx.taskId);
    const startedAt = new Date();
    const card = await runner.confirmationRequest(
      resolved,
      callContext,
      sessionTools,
    );
    if (card.kind === 'refused') {
      // The tool's check before the card refused it (deep-agents KD-3): no request, the model reads why.
      refuse(call, card);
      return undefined;
    }
    const { request } = card;
    let grant: ToolGrant | undefined;
    if (trainingUnasked) {
      // In a training the card's content is the decision, written by no one; the intent goes alone (KD-3,
      // place 1).
      ctx.logger.info('confirmation skipped: a training', {
        callId: call.callId,
        tool: call.tool,
        server: call.server,
        rootId: caller.rootId,
      });
    } else {
      // After the rights, the arguments and the repeat rule, and after the card's own check (KD-4).
      const { ruling, scheduleId, pair } = await ruleOn(
        agent,
        resolved,
        request.kind,
      );
      const ruled = {
        callId: call.callId,
        agentId: ctx.taskId,
        rootId: caller.rootId,
        scheduleId,
        server: pair?.server ?? null,
        tool: call.tool,
      };
      if (ruling.kind === 'refuse') {
        ctx.logger.info('tool call refused: nobody to confirm it', {
          ...ruled,
          reason: ruling.reason,
        });
        refuse(call, ruling);
        return undefined;
      }
      if (ruling.kind === 'card') return askUser(call, request);
      // The card's content is the decision, as in a training; the decision carries the grant.
      ctx.logger.info('tool call sent by a permission without a card', {
        ...ruled,
        grant: ruling.grant.kind,
      });
      grant = ruling.grant;
    }
    return closeSent(
      call,
      resolved,
      await runner.sendUnasked(
        resolved,
        callContext,
        request.payload.content,
        grant,
      ),
      startedAt,
    );
  };

  const runCalls = async (): Promise<StepResult> => {
    for (const call of openCalls) {
      if (call.state === sending) continue;
      if (ctx.signal.aborted) return abandon('signal aborted before the call');
      const callContext: ConfirmContext = {
        ...stepContext,
        // The next operation of a procedure reads this one's result.
        toEnd: call.origin.kind === 'procedure',
        ...(call.installationId === undefined
          ? {}
          : { installationId: call.installationId }),
      };

      const action = namedAction(requestedName(call), sessionTools, listed);
      if (action !== undefined) {
        const ended = await runAction(call, action, callContext);
        if (ended !== undefined) return ended;
        continue;
      }

      const check = checkCall(
        { callId: call.callId, toolName: requestedName(call), args: call.args },
        { sessionTools, caller },
      );
      // The row keeps the name as asked when the model step lacked the tool, so the pair comes from the step's tools.
      const target = callTargetOf(sessionTools, requestedName(call));
      await reportCheck(
        check,
        { callId: call.callId, ...target },
        { ownerId: session.ownerId, logger: ctx.logger, audit },
      );
      // Before any confirmation: a tool outside the turn's tools is never offered to the user (Flow 2).
      if (check.kind === 'refused') {
        // Only a name outside the step's tools is refused without a text of its own.
        refuse(call, {
          reason: check.reason,
          text: check.text ?? UNAVAILABLE_TOOL_TEXT,
        });
        continue;
      }
      const resolved = check.call;

      const needsCard = runner.needsConfirmation(resolved);
      if (
        decided === undefined &&
        (await refusedBeforeCard(call, resolved, needsCard))
      )
        continue;

      if (agent.delegates(resolved.tool)) {
        delegatedCalls.push({ call, args: resolved.args });
        continue;
      }

      // A training asks the user nothing (KD-3, place 1) but what the trainer of a test run asks him itself: its MCP
      // call goes the usual way, and `callMcp` ends a changing one `recorded`. Only there is a card skipped; where
      // nobody attends outside a training the card is refused.
      const trainingUnasked =
        caller.trainingId !== null &&
        (caller.attendance.kind === 'nobody' ||
          !answeredByTheUser(toolFactsOf(resolved.tool).cardKind));
      // A decided call takes the card's way even when its tool needs no card any more: a refusal must hold.
      if (
        decided !== undefined ||
        (needsCard && !(trainingUnasked && isMcp(resolved.tool)))
      ) {
        const userDecision = decisionOn(call);
        if (userDecision?.approve === false) {
          rejectByUser(call, userDecision);
          continue;
        }
        const startedAt = new Date();
        const ended =
          userDecision === undefined
            ? await askOrSend(call, resolved, callContext, trainingUnasked)
            : closeSent(
                call,
                resolved,
                await sendApproved(resolved, callContext, userDecision),
                startedAt,
                userDecision,
              );
        if (ended !== undefined) return ended;
        continue;
      }

      if (isInCommit(resolved)) {
        const run = await runner.planInCommit(resolved, callContext);
        closings.push(closeInCommit(call, resolved, run));
        continue;
      }

      const ended = await runUnasked(call, resolved, callContext);
      if (ended !== undefined) return ended;
    }

    return delegatedCalls.length > 0 ? delegate() : done();
  };

  try {
    return await runCalls();
  } catch (error) {
    if (!(error instanceof OwnerDisabledError)) throw error;
    return ownerDisabled();
  }
}
