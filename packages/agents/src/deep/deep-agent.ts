import { randomUUID } from 'node:crypto';
import {
  CHILD_FINISHED_KIND,
  type ChildFinishedPayload,
  ChildFinishedPayloadSchema,
  TASK_TOOL,
  procedureNameOf,
  type ProcedureDefinition,
  ToolOutcomeSchema,
} from '@overture-os/contracts';
import { DocumentsRepository } from '@overture-os/db';
import {
  isFinished,
  type StepContext,
  type StepResult,
} from '@overture-os/runtime';
import { Inject } from '@nestjs/common';

import { type AgentTask, BaseAgent } from '../agent/base-agent';
import { withCoreAgentPolicy } from '../agent/core-policy';
import { entriesOf, reportOf } from '../agent/step/deliver';
import type { TurnTools } from '../agent/step/turn-tools';
import type {
  CallClosing,
  Delegation,
  DelegationInput,
  FinalAnswer,
  FinalSubagentReport,
} from '../agent/step/delegation';
import { isBlank } from '../agent/rules/turn-rules';
import type { TurnAnswer, TurnEnd } from '../agent/step/model-step';
import type { CallState } from '../session/call-state';
import { procedureStoredResult } from '../session/call-records';
import type { ProcedureValue } from '../session/history-entries';
import { MASK_SECRETS } from '../agents.tokens';
import { resultForModel } from '../tools/results/large-result';
import {
  nextProcedureAction,
  procedureTool,
  projectOperation,
  type ProcedureDecision,
} from './procedures/procedure';
import type { SessionTool } from '../tools/tool-registry';
import type { TaskArgs } from './delegation-rules';
import type { AgentTool } from '../tools/tool';
import {
  createDelegations,
  createTaskTool,
  type Delegations,
  type TaskCall,
} from './task-delegation';
import { agentOwner, type AgentState } from '../agent/agent-state';

const { refused } = ToolOutcomeSchema.enum;

/** `task`, the deep agent's own tool (design-task.md KD-6): its calls run through the tool step, never alone. */
const TASK_TOOL_OF_KIND: readonly AgentTool[] = [createTaskTool()];

/** The one reminder an answer gets when its run has no report document. */
export const REPORT_DOCUMENT_NOTICE =
  'You cannot finish yet: this run has no report document written since it started or was continued. ' +
  'Write the full result as a notepad document marked as the report, a large one in parts, or change the report this run already has; then end with a short message that names the document.';

/** The `child_finished` of the step's messages, by child task id. */
function finishedChildren(ctx: StepContext): Map<string, ChildFinishedPayload> {
  const finished = new Map<string, ChildFinishedPayload>();
  for (const message of ctx.messages) {
    if (message.kind !== CHILD_FINISHED_KIND) continue;
    const payload = ChildFinishedPayloadSchema.parse(message.payload);
    finished.set(payload.taskId, payload);
  }
  return finished;
}

/**
 * The deep agent, the `deep_agent` task type, over the shared step of `BaseAgent` (deep-agents KD-2; design-task.md KD-4, KD-6): it gives
 * work to its subagents with `task`, whose calls of one answer are checked together and wait for their subagents;
 * with a final subagent only that subagent's completed answer ends the run.
 */
export class DeepAgent extends BaseAgent {
  override get executionPrompt(): string {
    return withCoreAgentPolicy(this.definition.prompt);
  }

  /** The run's report document is looked up at the end of each turn. */
  @Inject(DocumentsRepository)
  private readonly documentRows!: Pick<DocumentsRepository, 'latestReport'>;
  @Inject(MASK_SECRETS)
  private readonly maskProcedureSecrets!: (text: string) => string;

  /** The task tool and the procedures of this run's immutable version. */
  override get kindOwnTools(): readonly AgentTool[] {
    const { version } = this.run;
    return version.kind === 'deep_agent'
      ? [...TASK_TOOL_OF_KIND, ...version.content.procedures.map(procedureTool)]
      : TASK_TOOL_OF_KIND;
  }

  private procedureOf(
    call: Pick<CallState, 'tool' | 'server'>,
  ): ProcedureDefinition | undefined {
    const name = procedureNameOf(call.tool, call.server);
    const { version } = this.run;
    return name === null || version.kind !== 'deep_agent'
      ? undefined
      : version.content.procedures.find((procedure) => procedure.name === name);
  }

  override operationValue(
    state: AgentState,
    call: CallState,
    raw: unknown,
  ): ProcedureValue | undefined {
    const { origin } = call;
    if (origin.kind !== 'procedure') return undefined;
    const parent = state.calls.find(
      (candidate) => candidate.callId === origin.procedureCallId,
    );
    const operation =
      parent === undefined
        ? undefined
        : this.procedureOf(parent)?.operations.find(
            ({ id }) => id === origin.operationId,
          );
    const { version } = this.run;
    if (operation === undefined || version.kind !== 'deep_agent')
      return { kind: 'invalid', reason: 'operation definition is missing' };
    const value = projectOperation(operation, version.content.scripts, raw);
    if (value.kind !== 'valid' || operation.kind !== 'task') return value;
    return {
      kind: 'valid',
      fields: Object.fromEntries(
        Object.entries(value.fields).map(([name, field]) => [
          name,
          typeof field === 'string' ? this.maskProcedureSecrets(field) : field,
        ]),
      ),
    };
  }

  private async openOperation(
    taskId: string,
    parent: CallState,
    next: Extract<ProcedureDecision, { kind: 'open' }>,
  ): Promise<void> {
    await this.history.append(taskId, [
      {
        kind: 'procedure_operation',
        content: {
          procedureCallId: parent.callId,
          operationId: next.operationId,
          call: { ...next.call, callId: randomUUID() },
        },
      },
    ]);
  }

  /** The child id comes from the operation's actual delegation, and its session must belong to this caller. */
  private async evidenceExists(
    ctx: StepContext,
    ref: { agentId: string; callId: string },
    state: AgentState,
  ): Promise<boolean> {
    if (ref.agentId === ctx.taskId) {
      const call = state.calls.find(({ callId }) => callId === ref.callId);
      return (
        call?.origin.kind === 'procedure' &&
        call.result?.procedureValue?.kind === 'valid'
      );
    }
    const child = await this.sessions.get(ref.agentId);
    if (
      child === undefined ||
      child.parentId !== ctx.taskId ||
      child.ownerId !== agentOwner(ctx)
    )
      return false;
    const origin = state.calls.find(
      (call) => call.callId === child.startCallId,
    );
    if (
      origin?.origin.kind !== 'procedure' ||
      !origin.delegation?.taskIds.includes(child.taskId)
    )
      return false;
    const records = await this.history.callRecords(child.taskId, [ref.callId]);
    return records.some(
      (record) =>
        record.kind === 'tool_result' && record.content.outcome === 'success',
    );
  }

  override async toolStep(
    ctx: StepContext,
    state: AgentState,
    openCalls: readonly CallState[],
    turn: TurnTools,
  ): Promise<StepResult> {
    // An active parent runs one committed operation at a time; ordinary calls of the answer finish before a new procedure starts.
    const active = openCalls.find(
      (call) =>
        this.procedureOf(call) !== undefined &&
        state.calls.some(
          ({ origin }) =>
            origin.kind === 'procedure' &&
            origin.procedureCallId === call.callId,
        ),
    );
    if (active === undefined) {
      const ordinary = openCalls.filter(
        (call) => this.procedureOf(call) === undefined,
      );
      return super.toolStep(
        ctx,
        state,
        ordinary.length === 0 ? openCalls.slice(0, 1) : ordinary,
        turn,
      );
    }
    const procedure = this.procedureOf(active)!;
    const next = nextProcedureAction(
      procedure,
      active,
      state.calls,
      ctx.taskId,
    );
    if (next.kind === 'run')
      return super.toolStep(ctx, state, [next.call], turn);
    // Thrown, not `continue`: a shutdown would commit that, and the step's messages would be lost.
    ctx.signal.throwIfAborted();
    if (next.kind === 'open') {
      return {
        outcome: 'continue',
        commit: async () => {
          await this.openOperation(ctx.taskId, active, next);
          await this.history.append(ctx.taskId, await entriesOf(this, ctx));
        },
      };
    }
    let result: Exclude<ProcedureDecision, { kind: 'run' | 'open' }> = next;
    if (next.kind === 'completed') {
      for (const ref of next.evidence) {
        if (await this.evidenceExists(ctx, ref, state)) continue;
        result = {
          kind: 'incomplete',
          operationId: null,
          reason: 'required evidence is missing or inaccessible',
          completed: next.completed,
        };
        break;
      }
    }
    const value =
      result.kind === 'completed'
        ? {
            kind: result.kind,
            values: result.values,
            evidence: result.evidence,
          }
        : result;
    const { text, stored } = resultForModel(
      active.callId,
      { value, text: JSON.stringify(value) },
      await this.promptBlocks.toolResultSettings(),
    );
    return {
      outcome: 'continue',
      commit: async () => {
        const closed = await this.callRecords.close(this.caller, active, {
          outcome: result.kind === 'completed' ? 'success' : 'tool_error',
          resultText: text,
        });
        if (closed !== undefined && stored !== undefined)
          await this.callRecords.storeResult(ctx.taskId, active.callId, stored);
        await this.history.append(ctx.taskId, await entriesOf(this, ctx));
      },
    };
  }

  /** The subagent whose answer ends the run, from the version; `null` — the deep agent's own answer does. */
  private finalSubagent: string | null = null;

  /** The delegations of `task`; built in `start`. */
  private delegations!: Delegations;

  /** The shared start, then the version must be a deep agent's own: its final subagent is read from it. */
  override async start(task: AgentTask): Promise<void> {
    await super.start(task);
    // The settings of large results are read for each `task` ending (tool-result-reading R-5).
    this.delegations = createDelegations({
      sessions: this.sessions,
      history: this.history,
      messageRows: this.messageRows,
      callRecords: this.callRecords,
      resultSettings: () => this.promptBlocks.toolResultSettings(),
      maxDepth: this.config.maxDepth,
      files: this.files,
    });
    const { version, subagent } = this.run;
    if (version.kind !== 'deep_agent' || subagent !== null) {
      throw new Error(
        `Agent ${this.task.taskId} runs as a deep agent on ${version.kind} version ${version.id}`,
      );
    }
    this.finalSubagent = version.content.finalSubagent;
  }

  /**
   * The step after their start closes the sent `task` calls, never as `unknown`: each subagent by its
   * `child_finished` this step delivers, one without it as still running (data-model/design-runtime.md, KD-2,
   * the `task` tool contract).
   */
  override async closeDelegated(
    ctx: StepContext,
    calls: readonly CallState[],
    state: AgentState,
  ): Promise<CallClosing[]> {
    if (calls.length === 0) return [];
    const results = await this.delegations.closings(
      { taskId: ctx.taskId, ownerId: agentOwner(ctx), logger: ctx.logger },
      calls,
      finishedChildren(ctx),
    );
    return results.map((result): CallClosing => () => {
      const procedureValue =
        result.ending.outcome === 'success'
          ? this.operationValue(
              state,
              result.call,
              result.stored?.value ?? result.ending.resultText,
            )
          : undefined;
      return this.delegations.close(this.caller, {
        ...result,
        stored: procedureStoredResult(procedureValue, result.stored) ?? null,
        ending: {
          ...result.ending,
          ...(procedureValue === undefined ? {} : { procedureValue }),
        },
      });
    });
  }

  override delegates(tool: Pick<SessionTool, 'kind' | 'name'>): boolean {
    return (
      tool.kind === 'own' &&
      (tool.name === TASK_TOOL ||
        this.procedureOf({ tool: tool.name, server: null }) !== undefined)
    );
  }

  /**
   * The `task` calls of the answer, checked together once every other call is closed (KD-4): a refusal is
   * closed with its text; the accepted ones start their subagents in the commit, and the step waits for them.
   */
  override async delegate({
    ctx,
    caller,
    calls,
    loggedArgs,
  }: DelegationInput): Promise<Delegation> {
    const first = calls[0];
    const procedure =
      first === undefined ? undefined : this.procedureOf(first.call);
    if (first !== undefined && procedure !== undefined) {
      const next = nextProcedureAction(
        procedure,
        { ...first.call, args: first.args },
        [],
        ctx.taskId,
      );
      if (next.kind !== 'open') {
        return {
          refused: [
            {
              call: first.call,
              ending: {
                outcome: 'tool_error',
                resultText: JSON.stringify(next),
              },
            },
          ],
          accepted: 0,
          open: null,
        };
      }
      return {
        refused: [],
        accepted: 1,
        outcome: 'continue',
        open: async () => this.openOperation(ctx.taskId, first.call, next),
      };
    }
    // The schema checked the arguments against the session's `task`, as its declaration describes it.
    const taskCalls: TaskCall[] = calls.map(({ call, args }) => ({
      call,
      args: args as TaskArgs,
    }));
    const decision = await this.delegations.decide(caller, taskCalls);
    const refusals = decision.refused.map((refusal) => {
      const call = taskCalls.find(
        (candidate) => candidate.call.callId === refusal.callId,
      )?.call;
      if (call === undefined)
        throw new Error(
          `Refused task call ${refusal.callId} is not of this step`,
        );
      ctx.logger.info('task delegation refused', {
        agentId: ctx.taskId,
        rootId: ctx.rootId,
        ownerId: ctx.ownerId,
        callId: call.callId,
        args: loggedArgs(call),
        reason: refusal.reason,
        rule: refusal.rule,
      });
      return {
        call,
        ending: {
          outcome: refused,
          refusalReason: refusal.reason,
          resultText: refusal.text,
        },
      };
    });
    for (const accepted of decision.accepted) {
      ctx.logger.info('task delegation accepted', {
        agentId: ctx.taskId,
        rootId: ctx.rootId,
        ownerId: ctx.ownerId,
        callId: accepted.callId,
        subagent: accepted.subagent,
        form: accepted.form.kind,
        tasks: accepted.form.kind === 'single' ? 1 : accepted.form.items.length,
        answerFields: accepted.answerFields.length,
      });
    }
    return {
      refused: refusals,
      accepted: decision.accepted.length,
      open:
        decision.accepted.length === 0
          ? null
          : (effects) =>
              this.delegations.open({
                effects,
                caller,
                accepted: decision.accepted,
                procedureCallIds: new Set(
                  calls
                    .filter(({ call }) => call.origin.kind === 'procedure')
                    .map(({ call }) => call.callId),
                ),
                logger: ctx.logger,
              }),
    };
  }

  /**
   * The shared end of turn first; a `complete` then looks for a report document written since the run's last
   * start or continuation. Without one a notice asks for it once; the next such answer ends the run with its text
   * and no document. A step that continues the run never has a document: its `continued` event is not written yet.
   * Without a final subagent the document is the result, so once it is written an empty answer ends the run too;
   * otherwise an empty answer fails.
   */
  override async endOfTurn(
    ctx: StepContext,
    answer: TurnAnswer,
  ): Promise<TurnEnd> {
    const end = await super.endOfTurn(ctx, answer);
    const byDocument =
      end.ending.kind === 'empty_answer' && this.finalSubagent === null;
    if (end.ending.kind !== 'complete' && !byDocument) return end;
    const document = answer.continues
      ? undefined
      : await this.documentRows.latestReport(ctx.taskId);
    if (document !== undefined)
      return {
        ...end,
        ending: {
          kind: 'complete',
          report: end.ending.kind === 'complete' ? end.ending.report : '',
          document,
        },
      };
    if (isBlank(answer.text))
      return { ...end, ending: { kind: 'empty_answer' } };
    const run = {
      agentId: ctx.taskId,
      rootId: ctx.rootId,
      ownerId: ctx.ownerId,
      stepNo: ctx.stepNo,
    };
    if (answer.remindedOfReport) {
      ctx.logger.info('deep agent finished without a report document', run);
      return end;
    }
    ctx.logger.info('deep agent reminded of the report document', run);
    return {
      ...end,
      ending: {
        kind: 'notice',
        text: REPORT_DOCUMENT_NOTICE,
        asksReport: true,
      },
    };
  }

  /**
   * How the last finished single `task` of the final subagent ended, and its last message (DC-4; deep-agents
   * design-task.md KD-6): its call's result names the subagent's task, whose outcome its task keeps
   * (`TaskControl.get`). Read by kind, not from the step's entries: the result may stand before the last
   * compaction. `null` — the version names no final subagent, and the deep agent's own answer ends the run.
   */
  protected override async finalAnswer(
    ctx: StepContext,
  ): Promise<FinalAnswer | null> {
    const subagent = this.finalSubagent;
    if (subagent === null) return null;
    return { subagent, report: await this.finalSubagentReport(ctx, subagent) };
  }

  private async finalSubagentReport(
    ctx: StepContext,
    subagent: string,
  ): Promise<FinalSubagentReport | null> {
    const childTaskId = await this.messageRows.lastSingleTask(
      ctx.taskId,
      TASK_TOOL,
      subagent,
    );
    if (childTaskId === undefined) return null;
    const task = await this.tasks.get(childTaskId, agentOwner(ctx));
    // A call closed while its subagent still ran: that subagent has not answered yet.
    if (!isFinished(task.status)) return null;
    if (task.status === 'completed')
      return { status: 'completed', text: reportOf(task.result) };
    return {
      status: task.status === 'failed' ? 'failed' : 'stopped',
      text: null,
    };
  }
}
