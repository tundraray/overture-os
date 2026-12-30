import {
  AgentMessageKindSchema,
  CHILD_FINISHED_KIND,
  ChildFinishedPayloadSchema,
  type FormAnswers,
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
import { z } from 'zod';

import { OwnerDisabledError } from '../../access-gate';
import {
  type ActionRefusal,
  checkAction,
  type ComputerFacts,
  type NamedAction,
  namedAction,
  NO_COMPUTER,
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
  isLocalAction,
  isMcp,
  loggedArgsOf,
} from '../../tools/tool-registry';
import {
  ConfirmationResolutionSchema,
  hasOpenQuestion,
  isQuestion,
} from '../../session/task-tree';
import { agentOwner, type AgentState } from '../agent-state';
import {
  answeredByTheUser,
  ATTENDED_ONLY_REFUSAL,
  NOBODY_ATTENDS_REFUSAL,
  callRule,
  type CallRuleFacts,
  type CallRuling,
  type PastCall,
  planRefusal,
  type RepeatDecision,
  repeatMarkText,
  repeatOf,
  repeatRefusalText,
} from '../rules/call-rule';
import { awaitsLoading } from '../rules/request-tools';
import { closedCallsOfTurn } from '../rules/turn-rules';
import type { BaseAgent } from '../base-agent';
import type { CallClosing, DelegatedCall } from './delegation';
import { type ChildWaitingPayload, entriesOf, waitsForOf } from './deliver';
import { attendanceOf, messageMarksOf, toolFactsOf } from './offered-tools';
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

/**
 * The input of a confirmation question as the step needs it back (data-model/design-runtime.md, KD-3, Flow 2):
 * which call it is about and what was shown.
 */
const ConfirmationQuestionSchema = z.object({
  kind: z.string(),
  payload: z.object({ callId: z.string(), content: z.unknown() }).loose(),
});

/** The user's decision on one call, read from the answered question. */
interface CallDecision {
  readonly callId: string;
  readonly approve: boolean;
  readonly args?: unknown;
  /** The approval also allows the call's pair in the conversation. */
  readonly allowInConversation: boolean;
  /** `content` of the question's input, handed to the tool (code-execution KD-10; deep-agents KD-3). */
  readonly confirmed?: unknown;
  /** The user's answers to a question card, handed to the tool (agent-guidance KD-1). */
  readonly answers?: FormAnswers;
  /** What the user said with a refusal. */
  readonly comment?: string;
}

/** The decision as the call's records keep it. */
function writtenDecision({ approve, args }: CallDecision) {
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
): Promise<{ decision: CallDecision; questionId: string } | undefined> {
  for (const message of ctx.messages) {
    if (message.kind !== CHILD_FINISHED_KIND) continue;
    const notice = ChildFinishedPayloadSchema.parse(message.payload);
    if (notice.status !== 'completed' || closedChildren.has(notice.taskId))
      continue;
    const task = await agent.tasks.get(notice.taskId, agentOwner(ctx));
    if (!isQuestion(task)) continue;
    const { callId, content } = ConfirmationQuestionSchema.parse(
      task.input,
    ).payload;
    const resolution = ConfirmationResolutionSchema.parse(notice.result);
    return {
      questionId: notice.taskId,
      decision: {
        callId,
        approve: resolution.approve,
        allowInConversation: resolution.allowInConversation === true,
        ...(resolution.args === undefined ? {} : { args: resolution.args }),
        ...(content === undefined ? {} : { confirmed: content }),
        ...(resolution.answers === undefined
          ? {}
          : { answers: resolution.answers }),
        ...(resolution.comment === undefined
          ? {}
          : { comment: resolution.comment }),
      },
    };
  }
  return undefined;
}

/** What may stand for the user's decision on a call. */
type GrantFacts = Omit<CallRuleFacts, 'cardKind'>;

/** The ruling on a call and the facts the step logs with it. */
interface RuledCall {
  readonly ruling: CallRuling;
  readonly granted: GrantFacts;
}

/** The server–tool pair of an MCP tool; `null` for a tool of the platform, which no permission can name. */
function pairOf(resolved: ResolvedCall): ToolPair | null {
  const { server, tool } = callTarget(resolved.tool);
  return server === null ? null : { server, tool };
}

/**
 * Reads the facts of the call rule now: in a schedule's run its mark and its access level, which
 * the step read with the caller's attendance; and the pairs allowed to the conversation.
 */
async function grantFactsOf(
  agent: Pick<BaseAgent, 'conversationRows'>,
  { attendance, rootId }: ToolCaller,
  pair: ToolPair | null,
): Promise<GrantFacts> {
  const scheduleId =
    attendance.kind === 'schedule' ? attendance.scheduleId : null;
  // Without a mark the level is not read by the rule: `read` stands in for it.
  const scheduleAccess =
    attendance.kind === 'schedule'
      ? attendance.access
      : ScheduleAccessSchema.enum.read;
  const conversationPairs = await agent.conversationRows.grantedTools(rootId);
  return { pair, scheduleId, scheduleAccess, conversationPairs };
}

/** Asks the call rule by the facts read now. */
async function ruleOn(
  agent: Pick<BaseAgent, 'conversationRows'>,
  resolved: ResolvedCall,
  cardKind: string,
): Promise<RuledCall> {
  const granted = await grantFactsOf(agent, resolved.caller, pairOf(resolved));
  return { ruling: callRule({ ...granted, cardKind }), granted };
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

/**
 * The `child_waiting` of a subagent's first open card to its direct parent (turn-context KD-6, AC-05.2, AC-05.5),
 * read in the commit before the card's question is asked: none for a root, and none while another question of
 * the agent still waits — its open questions are its wait for the user, so there is no mark to keep.
 */
async function waitNoticeOf(
  agent: Pick<BaseAgent, 'tasks'>,
  ctx: StepContext,
  asked: AskedCall,
): Promise<{ parentId: string; payload: ChildWaitingPayload } | undefined> {
  const { parentId } = ctx;
  if (parentId === null) return undefined;
  const tree = await agent.tasks.listTree(ctx.rootId, agentOwner(ctx));
  if (hasOpenQuestion(tree, ctx.taskId)) return undefined;
  return {
    parentId,
    payload: {
      agentId: ctx.taskId,
      waitsFor: waitsForOf(asked.question.kind),
    },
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
    'history' | 'sessions' | 'messageRows' | 'tasks' | 'attention'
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
    const waitNotice =
      asked === undefined ? undefined : await waitNoticeOf(agent, ctx, asked);
    const questionId =
      asked === undefined ? undefined : await effects.ask(asked.question);
    if (waitNotice !== undefined) {
      const { parentId, payload } = waitNotice;
      const sent = await effects.enqueue({
        recipientId: parentId,
        kind: AgentMessageKindSchema.enum.child_waiting,
        payload,
        // A parent waiting for its children wakes to tell the user, unless it waits for him itself.
        wakesAwaiting: true,
      });
      ctx.logger.info('parent told the subagent waits for the user', {
        agentId: ctx.taskId,
        parentId,
        rootId: ctx.rootId,
        questionId,
        messageId: sent.messageId,
        waitsFor: payload.waitsFor,
      });
    }
    await agent.history.append(ctx.taskId, [
      ...(asked === undefined || questionId === undefined
        ? []
        : [
            {
              kind: 'tool_confirmation' as const,
              content: { callId: asked.call.callId, questionId },
            },
          ]),
      ...(await entriesOf(agent, ctx, closedChildren)),
    ]);
    // A question in any agent of the tree opens a decision of the root conversation (live-feed KD-4).
    if (questionId !== undefined) await agent.attention(ctx, 'decision');
  };
}

/**
 * The tool step of an agent, called by `BaseAgent.toolStep` (design-agents.md: KD-1, KD-4, Flow 1, Flow 5, DC-5,
 * DC-6, Invariants 1–3): runs the open calls of the model's last answer, in answer order. `openCalls` are the
 * agent's calls without a result; a step that took an `interrupt` comes here only with its sent delegated calls.
 * `turn` — the tools of the agent's turn: a call runs only from them, with the scripts of the step's loaded skills
 * (`stepToolsOf`); there is no second check of the registry or the gate, so a right revoked during a step takes
 * effect from the next step (tool-declaration.md).
 * `state` is the agent's: its session, the history the model sees — the step's loaded skills are read from it — and
 * all the calls of that history (`foldCalls`); the repeat rule counts the closed ones of the current turn.
 *
 * - What differs between the kinds of agents are the agent's methods: the closings of the sent delegated calls
 *   (`closeDelegated`), which calls are delegated (`delegates`), and their check (`delegate`). Only a deep agent
 *   delegates — its `task` calls (deep-agents/design-task.md KD-4).
 * - A sent delegated call is closed by the agent's next step, first, and never as `unknown`: from the
 *   `child_finished` of its subagents this step delivers, a subagent without one as still running
 *   (data-model/design-runtime.md). Their `child_finished` become no `child_report`.
 * - A call in `sending` — its `tool_sent` intent is written and it has no result — is never sent again:
 *   `unknown`, a code run `interrupted` by a restart, also when the owner is disabled. A step finds it so only
 *   when a step was lost after the intent; an interrupt or a stop closes it elsewhere.
 * - A call of a plugin's action, the model's or a press of a button, is decided whole by `checkAction`,
 *   then goes the same ways as any other: refused, asked about, sent by a decision or a permission, or run.
 * - Every other open call, in order: a name outside the turn's tools is `tool_not_in_definition` — not available —
 *   and arguments that do not fit the tool's schema `invalid_arguments`; a refused call never reaches its tool;
 *   a call the check allows goes through the repeat rule (agent-harness KD-5) — a third same call is
 *   `repeated_call`, audited for an MCP tool; a second one runs and its result's text gets the mark;
 *   a call needing confirmation without a decision is checked by its tool's `review`, if it has one, outside
 *   any transaction (deep-agents KD-3) — a refusal closes it `refused` with its text and asks nothing —
 *   then goes through the call rule (improvements design-server.md KD-1, KD-4): sent without a card under a
 *   schedule's or the conversation's grant, refused `unattended` in a schedule's run, or else it
 *   asks the user (`effects.ask`, data-model KD-3) and ends the step with `wait`, the ready
 *   results committed and the call's `tool_confirmation` written, the rest waiting; the answer comes as the
 *   question's `child_finished` to the next step (Flow 2); a rejected one is
 *   `rejected`; a confirmed one is sent once through `sendConfirmed` (intent through `guard`), and the step ends
 *   after it so its result is committed before anything else runs; an `outside` call runs under the
 *   step's signal, and a code run ends the step after it, one that outlives its call with its script's task created
 *   in the commit; an `in_commit` call runs in the commit, in a savepoint
 *   with its closing.
 * - A tool that throws unexpectedly ends its call `tool_error` with the error's text, the error logged whole,
 *   and the step goes on (data-model/design-runtime.md KD-6); a disabled owner and a broken rule of the
 *   runtime still end the step.
 * - The delegated calls the check lets through wait until every other call of the answer is closed, then are
 *   checked together (KD-4): a refusal is closed with its text; the accepted ones start their subagents as
 *   awaited children in the commit and the step ends with `wait`, which the runtime turns into waiting for them.
 * - A direct MCP call that needs the user's sign-in waits for it inside the call; a server such a call ended
 *   `auth_required` on is remembered to the end of the step, and later calls to it do not ask him again.
 * - The signal aborted around a call: the step throws the abort's reason, and the runtime takes it as a step given
 *   up. A `continue` would be committed on a shutdown, where the attempt is still current, and the step's messages
 *   would be lost. The intent fenced without an abort: `continue` without writes, rejected as no longer current.
 * - The gate refused the owner inside a call (a script's call from code, KD-4): that call and the rest do not
 *   start; the calls that ran are closed and the agent fails with `owner_disabled`.
 */
export async function runToolStep(
  agent: BaseAgent,
  ctx: StepContext,
  state: AgentState,
  openCalls: readonly CallState[],
  turn: TurnTools,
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
    computer,
  } = await stepToolsOf(agent, ctx, turn, state, []);
  // The marks of the root's last message, straight from the table: the call rule and the tools read the schedule
  // mark (chat-scheduling KD-4) from the caller of this step, plan mode rules the calls below (turn-context KD-4);
  // `read_skill` and a start by name read the step's list, `load_tools` the candidates, `connect_server` the servers the
  // state lists. Of the start of the request the step takes only the names no call opens; a script step of a procedure
  // may run before the first request has one.
  const { scheduleId, planMode } = await messageMarksOf(agent, ctx, []);
  const caller: ToolCaller = {
    ...agent.caller,
    attendance: await attendanceOf(agent, scheduleId),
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
  // The step as the runner's outside calls see it: an MCP server's request card carries the session's description.
  const stepContext: Omit<ConfirmContext, 'toEnd' | 'pressed'> = {
    taskId: ctx.taskId,
    signal: ctx.signal,
    logger: ctx.logger,
    deadline: ctx.deadline,
    description: session.description,
    guard: (work) => ctx.guard(work),
    yieldSlot: () => ctx.yieldSlot(),
    authRequiredServers,
  };
  const argsOf = (call: CallState): unknown =>
    loggedArgsOf(sessionTools, { name: requestedName(call), args: call.args });
  const closings: CallClosing[] = [];
  // Every sent delegated call closes in this step: its subagents' ends reach the model through its result.
  const closedChildren = new Set(
    openCalls.flatMap((call) => call.delegation?.taskIds ?? []),
  );
  const answered = await answerOf(agent, ctx, closedChildren);
  const decisionOn = (call: CallState): CallDecision | undefined =>
    answered?.decision.callId === call.callId ? answered.decision : undefined;
  // The answered question's end is read here, not reported to the model.
  if (answered !== undefined) closedChildren.add(answered.questionId);
  const turnCalls = closedCallsOfTurn(state);
  // The repeat rule's past: the closed calls of the turn, then each call of this step it lets through.
  const past: PastCall[] = turnCalls.map((earlier) => ({
    ...pastCallOf(earlier),
    outcome: earlier.result.outcome,
  }));
  // The repeat mark of a call, by its id: appended to its result's text however it ends, never to `stored` (KD-1).
  const marks = new Map<string, string>();
  const marked = (call: CallState, ending: CallEnding): CallEnding => {
    const mark = marks.get(call.callId);
    return mark === undefined ? ending : appended(ending, mark);
  };
  // The numbered sources of the turn so far (KD-2): those of its closed calls, then each call of this step adds its
  // own right after it ran, in call order. Numbered here, before the commit, which may repeat whole.
  let turnSources = turnCalls.reduce(
    (count, earlier) => count + earlier.result.sources.length,
    0,
  );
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
      decided?: CallDecision,
    ): CallClosing =>
    () =>
      agent.callRecords.close(
        caller,
        call,
        marked(call, ending),
        decided && writtenDecision(decided),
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
    decided?: CallDecision,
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
      decided && writtenDecision(decided),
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
      decided?: CallDecision,
    ): CallClosing =>
    async (effects) => {
      const execution =
        run.execution.kind === 'background'
          ? await startScriptTask(effects, run.execution)
          : run.execution;
      return closeExecuted(call, { ...run, execution }, decided);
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
      decided?: CallDecision,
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
          decided,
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
        decided,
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
    { reason, text, refusalDetail }: Omit<ActionRefusal, 'kind'>,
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
          refusalDetail,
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

  /** Ends the step with the question of the call: the ready results are committed, the rest wait. */
  const askUser = (
    call: CallState,
    { kind, payload }: ConfirmationRequest,
  ): StepResult => {
    ctx.logger.info('tool call awaits confirmation', {
      callId: call.callId,
      tool: call.tool,
      server: call.server,
      args: argsOf(call),
      outcome: null,
      reason: 'awaiting_confirmation',
    });
    ctx.logger.info(
      'agent step finished',
      stepLogFields(ctx, STEP_KIND, stepStartedAt, 'wait', {
        calls: closings.length,
        asked: call.callId,
      }),
    );
    return {
      outcome: 'wait',
      commit: commitOf(agent, ctx, closings, closedChildren, {
        call,
        question: {
          kind,
          payload: {
            ...payload,
            ...(call.installationId === undefined
              ? {}
              : { installationId: call.installationId }),
          },
        },
      }),
    };
  };

  const rejectByUser = (call: CallState, { comment }: CallDecision): void => {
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
    approved: CallDecision,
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

  /** Sends without a card a call a permission allows; `confirmed` — the content its card would have had. */
  const sendGranted = (
    resolved: ResolvedCall,
    callContext: ConfirmContext,
    confirmed: unknown,
    grant: ToolGrant,
    { pair, scheduleId }: GrantFacts,
  ): Promise<ConfirmedSend> => {
    ctx.logger.info('tool call sent by a permission without a card', {
      callId: resolved.callId,
      agentId: ctx.taskId,
      rootId: caller.rootId,
      scheduleId,
      server: pair?.server ?? null,
      tool: callTarget(resolved.tool).tool,
      grant: grant.kind,
    });
    return runner.sendUnasked(resolved, callContext, confirmed, grant);
  };

  /** Ends the step after a call sent by a decision or a permission: its result is committed before anything else runs. */
  const closeSent = (
    call: CallState,
    resolved: ResolvedCall,
    send: ConfirmedSend,
    startedAt: Date,
    decided?: CallDecision,
  ): StepResult => {
    if (send.kind === 'not_sent') {
      if (send.reason === 'fenced') return abandon('intent fenced');
      // The call is no longer awaiting: nothing is sent; what is ready is committed.
      return done();
    }
    if (send.kind === 'in_commit') {
      closings.push(closeInCommit(call, resolved, send.commit, decided));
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
        decided,
      ),
    );
    return done();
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
   * The computer a call was made for, as it is now: a message sent since from another one changes only the later calls.
   */
  const computerFor = async (
    { installationId }: CallState,
    tool: NamedAction['tool'],
  ): Promise<ComputerFacts> => {
    if (installationId === undefined || tool === null || !isLocalAction(tool))
      return NO_COMPUTER;
    const { address, projectId } = computer;
    if (
      address.kind === 'computer' &&
      address.installationId === installationId
    )
      return computer;
    return agent.localActions.computer({
      ownerId: caller.ownerId,
      address: { kind: 'computer', installationId },
      projectId,
      actions: [tool.action.declared.name],
    });
  };

  /**
   * A call of a plugin's action: `checkAction` decides it whole. Answers the step's end when the call is asked about or
   * was sent by a decision.
   */
  const runAction = async (
    call: CallState,
    { pair, tool }: NamedAction,
    callContext: ConfirmContext,
  ): Promise<StepResult | undefined> => {
    const callDecision = decisionOn(call);
    if (callDecision?.approve === false) {
      rejectByUser(call, callDecision);
      return undefined;
    }
    if (callDecision === undefined) assertNotAsked(call, ctx.taskId);
    const repeat =
      call.origin.kind === 'button' ? null : repeatOf({ call, past });
    const granted = await grantFactsOf(agent, caller, pair);
    const verdict = checkAction({
      tool,
      projectOpen,
      computer: await computerFor(call, tool),
      args: call.args,
      source:
        repeat === null
          ? { kind: 'button' }
          : { kind: 'model', repeat, planMode },
      consent: callDecision === undefined ? granted : 'approved',
    });
    if (verdict.kind === 'refuse') {
      refuse(call, verdict);
      return undefined;
    }
    if (repeat !== null && repeat.kind !== 'refuse') countRepeat(call, repeat);
    const resolved: ResolvedCall = {
      callId: call.callId,
      tool: verdict.tool,
      args: verdict.args,
      caller,
    };
    if (verdict.kind === 'ask') {
      const card = await runner.confirmationRequest(
        resolved,
        session,
        sessionTools,
      );
      if (card.kind === 'request') return askUser(call, card.request);
      refuse(call, card);
      return undefined;
    }
    const startedAt = new Date();
    if (callDecision !== undefined)
      return closeSent(
        call,
        resolved,
        await sendApproved(resolved, callContext, callDecision),
        startedAt,
        callDecision,
      );
    if (verdict.grant !== undefined)
      return closeSent(
        call,
        resolved,
        await sendGranted(
          resolved,
          callContext,
          undefined,
          verdict.grant,
          granted,
        ),
        startedAt,
      );
    return runUnasked(call, resolved, callContext);
  };

  const runCalls = async (): Promise<StepResult> => {
    for (const call of openCalls) {
      if (call.state === sending) continue;
      if (ctx.signal.aborted) return abandon('signal aborted before the call');
      const callContext: ConfirmContext = {
        ...stepContext,
        // The next operation of a procedure reads this one's result.
        toEnd: call.origin.kind === 'procedure',
        ...(call.origin.kind === 'button' ? { pressed: true as const } : {}),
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

      // After the check and before any confirmation: a third same call is never offered to the user (KD-5).
      const repeat = repeatOf({ call, past });
      if (repeat.kind === 'refuse') {
        if (target.server !== null) {
          await audit(
            toolRefusedEntry(
              session.ownerId,
              target.server,
              target.tool,
              repeatedCall,
            ),
          );
        }
        refuse(call, {
          reason: repeatedCall,
          text: repeatRefusalText(repeat.callIds),
        });
        continue;
      }
      countRepeat(call, repeat);

      // Plan mode: a changing call waits for the approved order of steps, and the order is proposed only in it. An
      // approved `propose_steps` passes: plan mode lasts until its result is written.
      const facts = toolFactsOf(resolved.tool);
      const needsCard = runner.needsConfirmation(resolved);
      const planRefused = planRefusal({ ...facts, planMode, needsCard });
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
        continue;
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
        continue;
      }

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
          !answeredByTheUser(facts.cardKind));
      if (needsCard && !(trainingUnasked && isMcp(resolved.tool))) {
        const callDecision = decisionOn(call);
        const startedAt = new Date();
        let send: ConfirmedSend;
        if (callDecision === undefined) {
          assertNotAsked(call, ctx.taskId);
          const card = await runner.confirmationRequest(
            resolved,
            session,
            sessionTools,
          );
          if (card.kind === 'refused') {
            // The tool's check before the card refused it (deep-agents KD-3): no request, the model reads why.
            refuse(call, card);
            continue;
          }
          const { request } = card;
          if (caller.attendance.kind === 'nobody' && !trainingUnasked) {
            ctx.logger.info('tool call refused: nobody attends', {
              callId: call.callId,
              agentId: ctx.taskId,
              rootId: caller.rootId,
              tool: call.tool,
              server: call.server,
            });
            refuse(call, NOBODY_ATTENDS_REFUSAL);
            continue;
          }
          if (trainingUnasked) {
            // In a training the card's content is the decision, written by no one; the intent goes alone (KD-3,
            // place 1).
            ctx.logger.info('confirmation skipped: a training', {
              callId: call.callId,
              tool: call.tool,
              server: call.server,
              rootId: caller.rootId,
            });
            send = await runner.sendUnasked(
              resolved,
              callContext,
              request.payload.content,
            );
          } else {
            // After the rights, the arguments and the repeat rule, and after the card's own check (KD-4).
            const { ruling, granted } = await ruleOn(
              agent,
              resolved,
              request.kind,
            );
            if (ruling.kind === 'refuse') {
              ctx.logger.info('tool call refused: nobody to confirm it', {
                callId: call.callId,
                agentId: ctx.taskId,
                rootId: caller.rootId,
                scheduleId: granted.scheduleId,
                server: call.server,
                tool: call.tool,
                reason: ruling.reason,
              });
              refuse(call, ruling);
              continue;
            }
            if (ruling.kind === 'card') return askUser(call, request);
            // The card's content is the decision, as in a training; the decision carries the grant.
            send = await sendGranted(
              resolved,
              callContext,
              request.payload.content,
              ruling.grant,
              granted,
            );
          }
        } else if (!callDecision.approve) {
          rejectByUser(call, callDecision);
          continue;
        } else {
          send = await sendApproved(resolved, callContext, callDecision);
        }
        return closeSent(call, resolved, send, startedAt, callDecision);
      }

      if (isInCommit(resolved)) {
        const run = await runner.planInCommit(resolved, ctx.logger);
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
