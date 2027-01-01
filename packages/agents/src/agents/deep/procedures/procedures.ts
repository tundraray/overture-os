import { randomUUID } from 'node:crypto';

import {
  procedureNameOf,
  type ProcedureDefinition,
} from '@overture-os/contracts';
import { type StepContext, type StepResult } from '@overture-os/runtime';

import {
  agentOwner,
  type CallState,
  type ProcedureValue,
} from '../../../session';
import { resultForModel, type AgentTool } from '../../../tools';
import {
  entriesOf,
  type AgentState,
  type Delegation,
  type DelegationInput,
} from '../../base';
import type { DeepAgent } from '../deep-agent';
import { closeWithResult } from '../task-delegation';

import {
  nextProcedureAction,
  procedureTool,
  projectOperation,
  type ProcedureDecision,
} from './procedure';

/**
 * The procedures of a deep agent's version as its steps run them: a call of a procedure is open while its operations run
 * one by one, each a call of its own in the agent's history.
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
        await closeWithResult(this.agent, {
          call: active,
          ending: {
            outcome: result.kind === 'completed' ? 'success' : 'tool_error',
            resultText: text,
          },
          stored,
        });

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
            ending: { outcome: 'tool_error', resultText: JSON.stringify(next) },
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
