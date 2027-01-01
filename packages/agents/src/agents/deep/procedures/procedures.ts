import { randomUUID } from 'node:crypto';

import {
  CHILD_FINISHED_KIND,
  ChildFinishedPayloadSchema,
  procedureNameOf,
  ToolOutcomeSchema,
  type ChildFinishedPayload,
  type ProcedureDefinition,
} from '@overture-os/contracts';
import type { StoredToolResult } from '@overture-os/db';
import type {
  StepContext,
  StepMessage,
  StepResult,
} from '@overture-os/runtime';

import {
  agentOwner,
  reportOf,
  type CallState,
  type ProcedureValue,
} from '../../../session';
import {
  failureTextOf,
  procedureStoredResult,
  resultForModel,
  type AgentTool,
  type CallEnding,
} from '../../../tools';
import {
  entriesOf,
  type AgentState,
  type Delegation,
  type DelegationInput,
} from '../../base';
import type { DeepAgent } from '../deep-agent';

import {
  nextProcedureAction,
  procedureTool,
  projectOperation,
  type ProcedureDecision,
} from './procedure';

const { success, tool_error: toolError } = ToolOutcomeSchema.enum;

/** Why an operation has no answer: its subagent failed or was stopped. */
function noAnswerText({ status, failure }: ChildFinishedPayload): string {
  return status === 'failed'
    ? `The subagent failed: ${failure?.reason ?? 'unknown'}: ${failureTextOf(failure?.message ?? '')}.`
    : 'The subagent was stopped.';
}

/**
 * The procedures of a deep agent's version as its steps run them: a call of a procedure is open while its operations run
 * one by one, each a call of its own in the agent's history. While a subagent works on an operation the agent answers
 * its messages; the next procedure begins after this one ends.
 */
export class Procedures {
  constructor(private readonly agent: DeepAgent) {}

  get tools(): readonly AgentTool[] {
    return this.agent.version.content.procedures.map(procedureTool);
  }

  /** The procedure a call names; `undefined` — the call is of another tool. */
  of(
    call: Pick<CallState, 'tool' | 'server'>,
  ): ProcedureDefinition | undefined {
    const name = procedureNameOf(call.tool, call.server);
    return name === null
      ? undefined
      : this.agent.version.content.procedures.find(
          (procedure) => procedure.name === name,
        );
  }

  /**
   * What a step runs of the agent's open calls: the operation whose subagent ended in the step's messages; then the
   * model's ordinary calls; then the procedure that has begun, or else the first one. While a subagent works on an
   * operation its procedure has nothing to run.
   */
  callsToRun(
    ctx: StepContext,
    state: AgentState,
    open: readonly CallState[],
  ): readonly CallState[] {
    const awaited = open.find((call) => call.delegation !== null);
    if (awaited !== undefined && this.endOf(ctx, awaited) !== undefined) {
      return [awaited];
    }

    const ordinary = open.filter(
      (call) => call.origin.kind === 'model' && this.of(call) === undefined,
    );

    if (ordinary.length > 0) return ordinary;
    if (awaited !== undefined) return [];

    const active = this.active(open, state.calls);
    return active === undefined ? open.slice(0, 1) : [active];
  }

  /** Whether an open procedure has something to run: no subagent works on its operation. */
  canGoOn(calls: readonly CallState[]): boolean {
    const open = calls.filter((call) => call.result === null);
    return (
      open.some((call) => this.of(call) !== undefined) &&
      open.every((call) => call.delegation === null)
    );
  }

  /** The `child_finished` of the call's subagent among the step's messages. */
  endOf(ctx: StepContext, call: CallState): StepMessage | undefined {
    return ctx.messages.find(
      ({ kind, payload }) =>
        kind === CHILD_FINISHED_KIND &&
        call.delegation?.taskIds.includes(
          ChildFinishedPayloadSchema.parse(payload).taskId,
        ),
    );
  }

  /**
   * The step that closes an operation with what its subagent gave. The end stands in the operation's result, so it does
   * not become a report; the other messages of the step are written after it.
   */
  async closeOperation(
    ctx: StepContext,
    state: AgentState,
    call: CallState,
    end: StepMessage,
  ): Promise<StepResult> {
    // Thrown, not `continue`: a shutdown would commit that, and the step's messages would be lost.
    ctx.signal.throwIfAborted();

    const finished = ChildFinishedPayloadSchema.parse(end.payload);

    const answer =
      finished.status === 'completed' ? reportOf(finished.result) : null;

    const { text, stored } = resultForModel(
      call.callId,
      { value: answer, text: answer ?? noAnswerText(finished) },
      await this.agent.promptBlocks.toolResultSettings(),
    );

    const procedureValue =
      answer === null ? undefined : this.operationValue(state, call, answer);

    ctx.logger.info('procedure operation closed', {
      agentId: ctx.taskId,
      rootId: ctx.rootId,
      ownerId: ctx.ownerId,
      callId: call.callId,
      childTaskId: finished.taskId,
      status: finished.status,
      reason: finished.failure?.reason ?? null,
      value: procedureValue?.kind ?? null,
    });

    return {
      outcome: 'continue',
      commit: async () => {
        await this.closeWithResult(
          call,
          {
            outcome: answer === null ? toolError : success,
            resultText: text,
            childTaskId: finished.taskId,
            ...(procedureValue === undefined ? {} : { procedureValue }),
          },
          procedureStoredResult(procedureValue, stored),
        );

        await this.agent.history.append(
          ctx.taskId,
          await entriesOf(this.agent, {
            taskId: ctx.taskId,
            ownerId: ctx.ownerId,
            type: ctx.type,
            input: ctx.input,
            messages: ctx.messages.filter((message) => message !== end),
          }),
        );
      },
    };
  }

  /** The open call whose operations have begun. */
  active(
    openCalls: readonly CallState[],
    calls: readonly CallState[],
  ): CallState | undefined {
    return openCalls.find(
      (call) =>
        this.of(call) !== undefined &&
        calls.some(
          ({ origin }) =>
            origin.kind === 'procedure' &&
            origin.procedureCallId === call.callId,
        ),
    );
  }

  /** What the open procedure call does next. */
  next(
    ctx: StepContext,
    state: AgentState,
    active: CallState,
  ): ProcedureDecision {
    return nextProcedureAction(
      this.of(active)!,
      active,
      state.calls,
      ctx.taskId,
    );
  }

  /** The step that opens the next operation of the call, or closes the call with what its operations gave. */
  async step(
    ctx: StepContext,
    state: AgentState,
    active: CallState,
    next: Exclude<ProcedureDecision, { kind: 'run' }>,
  ): Promise<StepResult> {
    // Thrown, not `continue`: a shutdown would commit that, and the step's messages would be lost.
    ctx.signal.throwIfAborted();

    if (next.kind === 'open') {
      return {
        outcome: 'continue',
        commit: async () => {
          await this.openOperation(ctx.taskId, active, next);

          await this.agent.history.append(
            ctx.taskId,
            await entriesOf(this.agent, ctx),
          );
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
      await this.agent.promptBlocks.toolResultSettings(),
    );

    return {
      outcome: 'continue',
      commit: async () => {
        await this.closeWithResult(
          active,
          {
            outcome: result.kind === 'completed' ? success : toolError,
            resultText: text,
          },
          stored,
        );

        await this.agent.history.append(
          ctx.taskId,
          await entriesOf(this.agent, ctx),
        );
      },
    };
  }

  /** Starts a procedure the model called: its first operation is opened in the step's commit, or the call is closed. */
  start(
    ctx: StepContext,
    { call, args }: DelegationInput['calls'][number],
  ): Delegation {
    const next = nextProcedureAction(
      this.of(call)!,
      { ...call, args },
      [],
      ctx.taskId,
    );

    if (next.kind !== 'open') {
      return {
        refused: [
          {
            call,
            ending: { outcome: toolError, resultText: JSON.stringify(next) },
          },
        ],
        accepted: 0,
        outcome: 'continue',
        open: null,
      };
    }

    return {
      refused: [],
      accepted: 1,
      outcome: 'continue',
      open: async () => this.openOperation(ctx.taskId, call, next),
    };
  }

  /** The checked value of an operation's result; `undefined` — the call is not of an operation. */
  operationValue(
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
        : this.of(parent)?.operations.find(
            ({ id }) => id === origin.operationId,
          );

    if (operation === undefined) {
      return { kind: 'invalid', reason: 'operation definition is missing' };
    }

    const value = projectOperation(
      operation,
      this.agent.version.content.scripts,
      raw,
    );

    if (value.kind !== 'valid' || operation.kind !== 'task') return value;

    return {
      kind: 'valid',
      fields: Object.fromEntries(
        Object.entries(value.fields).map(([name, field]) => [
          name,
          typeof field === 'string' ? this.agent.maskSecrets(field) : field,
        ]),
      ),
    };
  }

  /** Closes the call and stores its full result, when it has one. */
  private async closeWithResult(
    call: CallState,
    ending: CallEnding,
    stored: StoredToolResult | undefined,
  ): Promise<void> {
    const { callRecords, caller } = this.agent;
    const closed = await callRecords.close(caller, call, ending);
    if (closed !== undefined && stored !== undefined) {
      await callRecords.storeResult(caller.agentId, call.callId, stored);
    }
  }

  private async openOperation(
    taskId: string,
    parent: CallState,
    next: Extract<ProcedureDecision, { kind: 'open' }>,
  ): Promise<void> {
    await this.agent.history.append(taskId, [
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

    const child = await this.agent.sessions.get(ref.agentId);
    if (
      child === undefined ||
      child.parentId !== ctx.taskId ||
      child.ownerId !== agentOwner(ctx)
    ) {
      return false;
    }

    const origin = state.calls.find(
      (call) => call.callId === child.startCallId,
    );

    if (
      origin?.origin.kind !== 'procedure' ||
      !origin.delegation?.taskIds.includes(child.taskId)
    ) {
      return false;
    }

    const records = await this.agent.history.callRecords(child.taskId, [
      ref.callId,
    ]);

    return records.some(
      (record) =>
        record.kind === 'tool_result' && record.content.outcome === 'success',
    );
  }
}
