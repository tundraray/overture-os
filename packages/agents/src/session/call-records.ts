import { Inject, Injectable } from '@nestjs/common';

import {
  isCodeRunCall,
  ToolOutcomeSchema,
  TRY_SCRIPT_TOOL,
  type AppRef,
  type FileSummary,
  type RefusalDetail,
  type RunInterruption,
  type TaskStatus,
  type ToolInterruption,
  type ToolOutcome,
  type ToolRefusalReason,
  type ToolSource,
} from '@overture-os/contracts';
import {
  CodeCallsRepository,
  ToolResultsRepository,
  type CallKey,
  type StoredToolResult,
} from '@overture-os/db';

import { pluginActionCallEntry, type AccessAudit } from '../access-gate';
import { ACCESS_AUDIT, MASK_SECRETS } from '../agents.tokens';
import { pluginActionPair } from '../tools/plugin-action';
import { maskValue } from '../tools/results/large-result';
import { BackgroundRuns } from '../tools/run-code/background-runs';
import { INTERRUPTED_RUN_TEXTS } from '../tools/run-code/run-texts';
import { ScriptChanges } from '../tools/run-code/script-changes';

import { isDelegated, openCalls, type CallState } from './call-state';
import { History, type NewHistoryEntry } from './history';
import type {
  AgentToolDefinition,
  AnswerCall,
  HistoryEntry,
  ProcedureValue,
  SkillRead,
  ToolGrant,
} from './history-entries';

/** How a call ends; the times default to the moment of the write. */
export interface CallEnding {
  readonly outcome: ToolOutcome;
  readonly refusalReason?: ToolRefusalReason;
  readonly refusalDetail?: RefusalDetail | null;
  readonly resultText?: string;
  readonly procedureValue?: ProcedureValue;
  /** Script output of a successful `run_code` run (DC-14). */
  readonly output?: string;
  /** Why a started code run or a program on the user's computer was cut off. */
  readonly interruption?: ToolInterruption;
  /** The call's script goes on in its own task, which closes the run and its audit rows. */
  readonly background?: true;
  /** The tools a `try_script` run recorded and did not send, in call order (design-training.md). */
  readonly recorded?: readonly string[];
  /** Agent started by `start_agent`, or the subagent of a single `task` call. */
  readonly childTaskId?: string;
  /** The skill and the version a successful `read_skill` call read (plugins design-skills.md, KD-5). */
  readonly skill?: SkillRead;
  /** The tools a `load_tools` or `read_skill` call opened. */
  readonly tools?: readonly AgentToolDefinition[];
  /** The file a `save_file` call saved (conversation-files DC-10). */
  readonly file?: FileSummary;
  /** The `ui://` widget the listing of the called MCP tool named (chat-forms KD-5). */
  readonly resourceUri?: string;
  /** The app a `create_app` or `edit_app` call saved. */
  readonly app?: AppRef;
  /** The call's sources, numbered by the tools step before the commit (chat-elements KD-2); none by default. */
  readonly sources?: readonly ToolSource[];
  /** When the call went to its tool; the time of its `tool_sent` record wins. */
  readonly startedAt?: Date;
  readonly finishedAt?: Date;
}

/** Make checked operation results readable through the existing result reader. */
export function procedureStoredResult(
  value: ProcedureValue | undefined,
  stored: StoredToolResult | null | undefined,
): StoredToolResult | undefined {
  if (stored != null) return stored;
  if (value?.kind !== 'valid') return undefined;
  return { value: value.fields, text: JSON.stringify(value.fields, null, 2) };
}

/** The user's decision on a call, as its `tool_decision` record keeps it. */
export interface CallDecision {
  readonly approved: boolean;
  /** The arguments the user edited. */
  readonly args?: unknown;
  /** Whose permission sent the call (improvements design-server.md KD-3). */
  readonly grant?: ToolGrant;
  /** The CLI's request was allowed until its reply ends. */
  readonly forSession?: true;
}

/** The agent whose call is closed. */
export interface CallingAgent {
  readonly agentId: string;
  readonly rootId: string;
  readonly ownerId: string;
}

/** Whether the call is of a plugin's action. */
export const isActionCall = (
  call: Pick<AnswerCall, 'tool' | 'server'>,
): boolean => actionPairOf(call) !== null;

/** The pair of the plugin's action a call names; `null` — a call of another tool. */
function actionPairOf(call: Pick<AnswerCall, 'tool' | 'server'>) {
  return call.server === null ? pluginActionPair(call.tool) : null;
}

type ResultEntry = Extract<NewHistoryEntry, { kind: 'tool_result' }>;
/** A `tool_result` as it was written. */
type ClosedResult = Extract<HistoryEntry, { kind: 'tool_result' }>;

function decisionEntry(
  callId: string,
  decision: CallDecision,
): NewHistoryEntry {
  return {
    kind: 'tool_decision',
    content: {
      callId,
      approved: decision.approved,
      ...(decision.args === undefined ? {} : { args: decision.args }),
      ...(decision.grant === undefined ? {} : { grant: decision.grant }),
      ...(decision.forSession === undefined
        ? {}
        : { forSession: decision.forSession }),
    },
  };
}

/**
 * The `tool_result` of a call that ends at `finishedAt`; a `run_code` call also carries its script
 * output (DC-14), other tools have no `output` field; a `try_script` call carries what it recorded.
 */
function resultEntry(
  call: Pick<CallState, 'callId' | 'tool' | 'server' | 'args' | 'sentAt'>,
  ending: CallEnding,
  finishedAt: Date,
): ResultEntry {
  return {
    kind: 'tool_result',
    content: {
      callId: call.callId,
      tool: call.tool,
      server: call.server,
      args: call.args,
      outcome: ending.outcome,
      refusalReason: ending.refusalReason ?? null,
      refusalDetail: ending.refusalDetail ?? null,
      text: ending.resultText ?? null,
      ...(ending.procedureValue === undefined
        ? {}
        : { procedureValue: ending.procedureValue }),
      ...(isCodeRunCall(call.tool, call.server)
        ? { output: ending.output ?? null }
        : {}),
      ...(ending.interruption === undefined
        ? {}
        : { interruption: ending.interruption }),
      ...(call.tool === TRY_SCRIPT_TOOL &&
      call.server === null &&
      ending.recorded !== undefined
        ? { recorded: [...ending.recorded] }
        : {}),
      startedAt: call.sentAt ?? (ending.startedAt ?? finishedAt).toISOString(),
      finishedAt: finishedAt.toISOString(),
      ...(ending.childTaskId === undefined
        ? {}
        : { childTaskId: ending.childTaskId }),
      ...(ending.skill === undefined ? {} : { skill: ending.skill }),
      ...(ending.tools === undefined ? {} : { tools: [...ending.tools] }),
      file: ending.file ?? null,
      ...(ending.resourceUri === undefined
        ? {}
        : { resourceUri: ending.resourceUri }),
      ...(ending.app === undefined ? {} : { app: ending.app }),
      sources: [...(ending.sources ?? [])],
    },
  };
}

/**
 * What the model reads for a call that may have reached its server but whose answer never came: a step lost
 * after the intent, an interrupt, a stop, a fork's copy.
 */
const ANSWER_LOST_TEXT =
  'The run stopped while this call was in flight, so its answer was lost. Nobody rejected the call. ' +
  'The action may have been carried out. Do not repeat it before checking whether it was.';

/** The same for an action on the user's computer. */
export const LOST_ON_COMPUTER_TEXT =
  "The connection with the user's computer was lost while this action ran, so its result is unknown. " +
  'The action may have been carried out in part or whole. Check the project folder first, and only then decide whether to repeat it.';

/**
 * How a call with the `tool_sent` intent and no result closes: it may have reached its server or the user's computer,
 * so it is «unknown» with the text of the lost answer; a code run is «interrupted» with its cause, as each call of its script has its own
 * audit row.
 */
export function lostEnding(
  call: Pick<CallState, 'tool' | 'server' | 'installationId'>,
  interruption: RunInterruption,
): CallEnding {
  const { unknown, interrupted } = ToolOutcomeSchema.enum;
  return isCodeRunCall(call.tool, call.server)
    ? {
        outcome: interrupted,
        interruption,
        resultText: INTERRUPTED_RUN_TEXTS[interruption],
      }
    : {
        outcome: unknown,
        resultText:
          call.installationId === undefined
            ? ANSWER_LOST_TEXT
            : LOST_ON_COMPUTER_TEXT,
      };
}

/** What the model reads for an action of a plugin the user stopped after it was sent. */
const STOPPED_ACTION_TEXT =
  'The user stopped this action while it ran. Part of its changes may have been made. ' +
  'Check what was done before repeating it.';
/** The same for an action on the user's computer. */
const STOPPED_ON_COMPUTER_TEXT =
  'The user stopped this action while it ran on their computer. Part of its changes may have been made. ' +
  'Check the project folder before repeating it.';

/** What the closing of a call left open reads of it. */
type CutOffCall = Pick<
  CallState,
  'tool' | 'server' | 'sentAt' | 'installationId'
>;

/**
 * Closing on an interrupt or a stop: a call that never went out and a plugin's action are «interrupted», any other sent
 * call is lost.
 */
function interruptedEnding(call: CutOffCall): CallEnding {
  const { interrupted } = ToolOutcomeSchema.enum;
  if (call.sentAt === null) return { outcome: interrupted };
  if (!isActionCall(call)) return lostEnding(call, 'stopped');
  return call.installationId === undefined
    ? { outcome: interrupted, resultText: STOPPED_ACTION_TEXT }
    : {
        outcome: interrupted,
        interruption: 'stopped',
        resultText: STOPPED_ON_COMPUTER_TEXT,
      };
}

/** Closing on a failure or a loss: nobody stopped the call, so a sent one is lost; one never sent did not run. */
export function failedEnding(call: CutOffCall): CallEnding {
  return call.sentAt === null
    ? { outcome: ToolOutcomeSchema.enum.interrupted }
    : lostEnding(call, 'restarted');
}

/** Closing at the end of the agent or of its CLI's turn. */
export const endingAtEnd = (
  call: CutOffCall,
  end: Extract<TaskStatus, 'stopped' | 'failed'>,
): CallEnding =>
  end === 'stopped' ? interruptedEnding(call) : failedEnding(call);

/**
 * The open calls as an interrupt or a stop closes them at `finishedAt`, without the changes of their scripts: a copied
 * history and the derived view of a stopped agent's one. A sent `task` call is
 * not among them: the agent's next step closes it from its subagents' `child_finished`
 * (data-model/design-runtime.md).
 */
export function interruptedResults(
  open: readonly Pick<
    CallState,
    | 'callId'
    | 'tool'
    | 'server'
    | 'args'
    | 'sentAt'
    | 'delegation'
    | 'installationId'
  >[],
  finishedAt: Date,
): ResultEntry[] {
  return open
    .filter((call) => !isDelegated(call))
    .map((call) => resultEntry(call, interruptedEnding(call), finishedAt));
}

/**
 * The records of tool calls in `messages`, over the session's `History` and the queries of
 * `CodeCallsRepository`: every change of a call is an appended record, written in a step's
 * commit or its `guard`. Each write first reads the call's records, so a closed call
 * gets no second result and a sent call no second intent (Invariants 1, 2); the unique index
 * `messages_call_once_idx` holds the same.
 */
@Injectable()
export class CallRecords {
  constructor(
    @Inject(History) private readonly history: History,
    @Inject(CodeCallsRepository)
    private readonly codeCallRows: CodeCallsRepository,
    @Inject(ToolResultsRepository)
    private readonly toolResultRows: ToolResultsRepository,
    @Inject(BackgroundRuns)
    private readonly backgroundRuns: Pick<BackgroundRuns, 'drop'>,
    @Inject(ScriptChanges)
    private readonly scriptChanges: Pick<ScriptChanges, 'after'>,
    /** Gets the record of every closed call of a plugin's action. */
    @Inject(ACCESS_AUDIT) private readonly audit: AccessAudit,
    @Inject(MASK_SECRETS) private readonly mask: (text: string) => string,
  ) {}

  /** Writes the full result of a closed call, which the reading tools page through (tool-result-reading R-1). */
  storeResult(
    taskId: string,
    callId: string,
    stored: StoredToolResult,
  ): Promise<void> {
    return this.toolResultRows.insert({ taskId, callId, ...stored });
  }

  /**
   * Closes the call with its result and returns the appended `tool_result`; `undefined` when the call
   * is closed already. `decision` is written first unless the call has one. Closing a code run also kills a process
   * that a lost step left behind and closes the open calls from code of a dead one as `unknown`, however the run itself
   * ended, and the result of the run lists its external changes; a run that goes on in the background is left alone.
   * A call of a plugin's action leaves its audit record in the same transaction.
   */
  async close(
    agent: CallingAgent,
    call: AnswerCall & Pick<CallState, 'origin'>,
    ending: CallEnding,
    decision?: CallDecision,
  ): Promise<ClosedResult | undefined> {
    const { agentId: taskId } = agent;
    const records = await this.history.callRecords(taskId, [call.callId]);
    if (records.some((record) => record.kind === 'tool_result'))
      return undefined;
    const sent = records.find((record) => record.kind === 'tool_sent');
    const closing = {
      ...call,
      args: sent?.content.args === undefined ? call.args : sent.content.args,
      sentAt: sent?.content.startedAt ?? null,
    };
    if (isCodeRunCall(call.tool, call.server) && ending.background !== true) {
      const run = { taskId, callId: call.callId };
      if (!this.backgroundRuns.drop(run))
        await this.codeCallRows.closeOpenOfRun(run);
    }
    const decided = records.some((record) => record.kind === 'tool_decision');
    const appended = await this.history.append(taskId, [
      ...(decision === undefined || decided
        ? []
        : [decisionEntry(call.callId, decision)]),
      resultEntry(
        closing,
        await this.withChanges(taskId, call, ending),
        ending.finishedAt ?? new Date(),
      ),
    ]);
    const result = appended.at(-1);
    if (result?.kind !== 'tool_result')
      throw new Error(`The result of call ${call.callId} was not appended`);
    const pair = actionPairOf(call);
    if (pair !== null)
      await this.audit(
        pluginActionCallEntry({
          ownerId: agent.ownerId,
          pair,
          outcome: ending.outcome,
          reason: ending.refusalReason,
          callId: call.callId,
          place: {
            threadId: agent.rootId,
            agentId: taskId,
            source: call.origin.kind,
          },
          args: maskValue(closing.args, this.mask),
        }),
      );
    return result;
  }

  /** The ending of a code run with its external changes listed after its text; any other ending as it is. */
  private async withChanges(
    taskId: string,
    { callId, tool, server }: AnswerCall,
    ending: CallEnding,
  ): Promise<CallEnding> {
    if (!isCodeRunCall(tool, server) || ending.background === true)
      return ending;
    const run = { taskId, callId };
    const text = await this.scriptChanges.after(ending.resultText ?? '', run);
    return text === '' ? ending : { ...ending, resultText: text };
  }

  /** The results `closeInterrupted` is about to write, for the model call that goes before the write. */
  interruptedPreview(
    taskId: string,
    calls: readonly CallState[],
  ): Promise<ResultEntry[]> {
    const finishedAt = new Date();
    return Promise.all(
      calls
        .filter((call) => !isDelegated(call))
        .map(async (call) =>
          resultEntry(
            call,
            await this.withChanges(taskId, call, interruptedEnding(call)),
            finishedAt,
          ),
        ),
    );
  }

  /** Closes the given open calls in their order as an interrupt or a stop does. */
  async closeInterrupted(
    agent: CallingAgent,
    calls: readonly CallState[],
  ): Promise<void> {
    for (const call of calls)
      await this.close(agent, call, interruptedEnding(call));
  }

  /** Closes the open calls of plugins' actions of an agent whose turn is over; its other calls stay as they are. */
  async closeActions(
    agent: CallingAgent,
    end: Extract<TaskStatus, 'stopped' | 'failed'>,
  ): Promise<void> {
    for (const call of openCalls(await this.history.visible(agent.agentId)))
      if (isActionCall(call))
        await this.close(agent, call, endingAtEnd(call, end));
  }

  /**
   * Writes the user's approval and the `tool_sent` intent of a call that awaits confirmation, before
   * the call goes out (KD-4, Invariant 2). `args` — the arguments the user edited; they replace the
   * call's. `false` when the call does not await confirmation — then it must not be sent. With `grant` — the third
   * answer «allow in this conversation» — the decision carries it.
   */
  markSent(
    call: CallKey & { readonly args?: unknown },
    grant?: ToolGrant,
  ): Promise<boolean> {
    return this.appendIntent(call, true, grant);
  }

  /**
   * Writes the `tool_sent` intent of a call sent without asking anyone. A `read` code run's and a training tree's go
   * alone, with no decision; one sent by a permission gets the decision «confirmed» with its `grant` before it.
   * `false` when the call is sent or closed already.
   */
  markIntent(call: CallKey, grant?: ToolGrant): Promise<boolean> {
    return this.appendIntent(call, false, grant);
  }

  /** Writes the user's decision on a call that its CLI runs itself; a call keeps its first one. */
  async recordDecision(call: CallKey, decision: CallDecision): Promise<void> {
    const records = await this.history.callRecords(call.taskId, [call.callId]);
    if (records.some((record) => record.kind === 'tool_decision')) return;
    await this.history.append(call.taskId, [
      decisionEntry(call.callId, decision),
    ]);
  }

  private async appendIntent(
    call: CallKey & { readonly args?: unknown },
    asked: boolean,
    grant: ToolGrant | undefined,
  ): Promise<boolean> {
    const records = await this.history.callRecords(call.taskId, [call.callId]);
    const kinds = new Set(records.map((record) => record.kind));
    if (
      (asked && !kinds.has('tool_confirmation')) ||
      kinds.has('tool_sent') ||
      kinds.has('tool_result')
    ) {
      return false;
    }
    const edited = call.args === undefined ? {} : { args: call.args };
    const granted = grant === undefined ? {} : { grant };
    await this.history.append(call.taskId, [
      ...(asked || grant !== undefined
        ? [
            decisionEntry(call.callId, {
              approved: true,
              ...edited,
              ...granted,
            }),
          ]
        : []),
      {
        kind: 'tool_sent',
        content: {
          callId: call.callId,
          startedAt: new Date().toISOString(),
          ...edited,
        },
      },
    ]);
    return true;
  }
}
