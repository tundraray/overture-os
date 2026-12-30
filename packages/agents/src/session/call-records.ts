import {
  CodeCallsRepository,
  type CallKey,
  type StoredToolResult,
  ToolResultsRepository,
} from '@overture-os/db';
import {
  type AppRef,
  type FileSummary,
  isCodeRunCall,
  type RunInterruption,
  TRY_SCRIPT_TOOL,
  type ToolOutcome,
  ToolOutcomeSchema,
  type ToolRefusalReason,
  type ToolSource,
} from '@overture-os/contracts';
import { Inject, Injectable } from '@nestjs/common';

import { BackgroundRuns } from '../tools/run-code/background-runs';
import { ScriptChanges } from '../tools/run-code/script-changes';
import { INTERRUPTED_RUN_TEXTS } from '../tools/run-code/run-texts';
import { type CallState, isDelegated } from './call-state';
import type {
  AgentToolDefinition,
  AnswerCall,
  HistoryContent,
  HistoryEntry,
  ProcedureValue,
  SkillRead,
  ToolGrant,
} from './history-entries';
import { History, type NewHistoryEntry } from './history';

/** The refused model of a refusal by model (design-runtime.md). */
export type RefusalDetail = HistoryContent<'tool_result'>['refusalDetail'];

/** How a call ends; the times default to the moment of the write. */
export interface CallEnding {
  readonly outcome: ToolOutcome;
  readonly refusalReason?: ToolRefusalReason;
  readonly refusalDetail?: RefusalDetail;
  readonly resultText?: string;
  readonly procedureValue?: ProcedureValue;
  /** Script output of a successful `run_code` run (DC-14). */
  readonly output?: string;
  /** Why a started code run was cut off; only with `interrupted`. */
  readonly interruption?: RunInterruption;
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
}

type ResultEntry = Extract<NewHistoryEntry, { kind: 'tool_result' }>;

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

/**
 * How a call with the `tool_sent` intent and no result closes: it may have reached its server, so it is «unknown»
 * with the text of the lost answer; a code run is «interrupted» with its cause, as each call of its script has its own
 * audit row.
 */
export function lostEnding(
  call: Pick<CallState, 'tool' | 'server'>,
  interruption: RunInterruption,
): CallEnding {
  const { unknown, interrupted } = ToolOutcomeSchema.enum;
  return isCodeRunCall(call.tool, call.server)
    ? {
        outcome: interrupted,
        interruption,
        resultText: INTERRUPTED_RUN_TEXTS[interruption],
      }
    : { outcome: unknown, resultText: ANSWER_LOST_TEXT };
}

/** Closing on an interrupt or a stop: a call that never went out is «interrupted», a sent one is lost. */
function interruptedEnding(
  call: Pick<CallState, 'tool' | 'server' | 'sentAt'>,
): CallEnding {
  return call.sentAt === null
    ? { outcome: ToolOutcomeSchema.enum.interrupted }
    : lostEnding(call, 'stopped');
}

/**
 * The open calls as an interrupt or a stop closes them at `finishedAt`, without the changes of their scripts: a copied
 * history and the derived view of a stopped agent's one. A sent `task` call is
 * not among them: the agent's next step closes it from its subagents' `child_finished`
 * (data-model/design-runtime.md).
 */
export function interruptedResults(
  open: readonly CallState[],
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
   */
  async close(
    taskId: string,
    call: AnswerCall,
    ending: CallEnding,
    decision?: CallDecision,
  ): Promise<Extract<HistoryEntry, { kind: 'tool_result' }> | undefined> {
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
    taskId: string,
    calls: readonly CallState[],
  ): Promise<void> {
    for (const call of calls)
      await this.close(taskId, call, interruptedEnding(call));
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
