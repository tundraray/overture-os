import { Inject } from '@nestjs/common';

import {
  CHILD_FINISHED_KIND,
  ChildFinishedPayloadSchema,
  TASK_TOOL,
  ToolOutcomeSchema,
  type ChildFinishedPayload,
} from '@overture-os/contracts';
import { DocumentsRepository } from '@overture-os/db';
import {
  isFinished,
  type StepContext,
  type StepResult,
} from '@overture-os/runtime';

import { agentOwner, type CallState, type ProcedureValue } from '../../session';
import { MASK_SECRETS } from '../../shared';
import type { DeepAgentVersion } from '../../start';
import {
  procedureStoredResult,
  type AgentTool,
  type SessionTool,
} from '../../tools';
import {
  isBlank,
  ModelAgent,
  reportOf,
  withCoreAgentPolicy,
  type AgentState,
  type CallClosing,
  type Delegation,
  type DelegationInput,
  type FinalAnswer,
  type FinalSubagentReport,
  type TurnAnswer,
  type TurnEnd,
  type TurnTools,
} from '../base';

import type { TaskArgs } from './delegation-rules';
import { Procedures } from './procedures/procedures';
import {
  checkDelegations,
  closeWithResult,
  createTaskTool,
  delegationClosings,
  openDelegations,
} from './task-delegation';

const { refused } = ToolOutcomeSchema.enum;

/** `task`, the deep agent's own tool: its calls run through the tool step, never alone. */
const TASK_TOOL_OF_KIND: readonly AgentTool[] = [createTaskTool()];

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
 * The deep agent, the `deep_agent` task type, over the shared step of `ModelAgent`: it gives
 * work to its subagents with `task`, whose calls of one answer are checked together and wait for their subagents;
 * with a final subagent only that subagent's completed answer ends the run.
 */
export class DeepAgent extends ModelAgent {
  override get executionPrompt(): string {
    return withCoreAgentPolicy(this.definition.prompt);
  }

  /** The run's report document is looked up at the end of each turn. */
  @Inject(DocumentsRepository)
  private readonly documentRows!: Pick<DocumentsRepository, 'latestReport'>;

  @Inject(MASK_SECRETS)
  readonly maskSecrets!: (text: string) => string;

  /** The run's version: a deep agent's own, not one of its subagents. */
  get version(): DeepAgentVersion {
    const { version, subagent } = this.run;
    if (version.kind !== 'deep_agent' || subagent !== null) {
      throw new Error(
        `Agent ${this.task.taskId} runs as a deep agent on ${version.kind} version ${version.id}`,
      );
    }

    return version;
  }

  /** The task tool and the procedures of this run's immutable version. */
  override get kindOwnTools(): readonly AgentTool[] {
    return [...TASK_TOOL_OF_KIND, ...this.procedures.tools];
  }

  /** The procedures of this run's immutable version. */
  private get procedures(): Procedures {
    return new Procedures(this);
  }

  override operationValue(
    state: AgentState,
    call: CallState,
    raw: unknown,
  ): ProcedureValue | undefined {
    return this.procedures.operationValue(state, call, raw);
  }

  override toolStep(
    ctx: StepContext,
    state: AgentState,
    openCalls: readonly CallState[],
    turn: TurnTools,
  ): Promise<StepResult> {
    const procedures = this.procedures;
    // An active parent runs one committed operation at a time; ordinary calls of the answer finish before a new procedure starts.
    const active = procedures.active(openCalls, state.calls);

    if (active === undefined) {
      const ordinary = openCalls.filter(
        (call) => procedures.of(call) === undefined,
      );

      return super.toolStep(
        ctx,
        state,
        ordinary.length === 0 ? openCalls.slice(0, 1) : ordinary,
        turn,
      );
    }

    const next = procedures.next(ctx, state, active);

    return next.kind === 'run'
      ? super.toolStep(ctx, state, [next.call], turn)
      : procedures.step(ctx, state, active, next);
  }

  /**
   * The step after their start closes the sent `task` calls, never as `unknown`: each subagent by its
   * `child_finished` this step delivers, one without it as still running.
   */
  override async closeDelegated(
    ctx: StepContext,
    calls: readonly CallState[],
    state: AgentState,
  ): Promise<CallClosing[]> {
    if (calls.length === 0) return [];

    const results = await delegationClosings(
      this,
      ctx.logger,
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

      return closeWithResult(this, {
        call: result.call,
        stored: procedureStoredResult(procedureValue, result.stored),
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
        this.procedures.of({ tool: tool.name, server: null }) !== undefined)
    );
  }

  /**
   * The `task` calls of the answer, checked together once every other call is closed: a refusal is
   * closed with its text; the accepted ones start their subagents in the commit, and the step waits for them.
   */
  override async delegate({
    ctx,
    caller,
    calls,
    loggedArgs,
  }: DelegationInput): Promise<Delegation> {
    const [first] = calls;
    if (first !== undefined && this.procedures.of(first.call) !== undefined) {
      return this.procedures.start(ctx, first);
    }

    // The schema checked the arguments against the session's `task`, as its declaration describes it.
    const decision = await checkDelegations(
      this,
      calls.map(({ call, args }) => ({ call, args: args as TaskArgs })),
    );

    ctx.logger.info('task delegations checked', {
      agentId: ctx.taskId,
      rootId: ctx.rootId,
      ownerId: ctx.ownerId,
      accepted: decision.accepted.map(
        ({ call, subagent, form, answerFields }) => ({
          callId: call.callId,
          subagent,
          form: form.kind,
          tasks: form.kind === 'single' ? 1 : form.items.length,
          answerFields: answerFields.length,
        }),
      ),
      refused: decision.refused.map(({ call, reason, rule }) => ({
        callId: call.callId,
        args: loggedArgs(call),
        reason,
        rule,
      })),
    });

    return {
      refused: decision.refused.map(({ call, reason, text }) => ({
        call,
        ending: {
          outcome: refused,
          refusalReason: reason,
          resultText: text,
        },
      })),
      accepted: decision.accepted.length,
      open:
        decision.accepted.length === 0
          ? null
          : (effects) =>
              openDelegations(this, {
                effects,
                caller,
                accepted: decision.accepted,
                logger: ctx.logger,
              }),
    };
  }

  /**
   * The shared end of turn first; a `complete` then looks for a report document written since the run's last
   * start or continuation. Without one the answer ends the run with its text and no document. A step that continues the
   * run never has a document: its `continued` event is not written yet. Without a final subagent the document is the
   * result, so once it is written an empty answer ends the run too; otherwise an empty answer fails.
   */
  override async endOfTurn(
    ctx: StepContext,
    answer: TurnAnswer,
  ): Promise<TurnEnd> {
    const end = await super.endOfTurn(ctx, answer);

    const byDocument =
      end.ending.kind === 'empty_answer' &&
      this.version.content.finalSubagent === null;

    if (end.ending.kind !== 'complete' && !byDocument) return end;

    const document = answer.continues
      ? undefined
      : await this.documentRows.latestReport(ctx.taskId);

    if (document !== undefined) {
      return {
        ...end,
        ending: {
          kind: 'complete',
          report: end.ending.kind === 'complete' ? end.ending.report : '',
          document,
        },
      };
    }
    if (isBlank(answer.text)) {
      return { ...end, ending: { kind: 'empty_answer' } };
    }

    ctx.logger.info('deep agent finished without a report document', {
      agentId: ctx.taskId,
      rootId: ctx.rootId,
      ownerId: ctx.ownerId,
      stepNo: ctx.stepNo,
    });

    return end;
  }

  /**
   * How the last finished single `task` of the final subagent ended, and its last message: its call's result names the
   * subagent's task, whose outcome its task keeps (`TaskControl.get`). Read by kind, not from the step's entries: the result may stand before the last
   * compaction. `null` — the version names no final subagent, and the deep agent's own answer ends the run.
   */
  protected override async finalAnswer(
    ctx: StepContext,
  ): Promise<FinalAnswer | null> {
    const subagent = this.version.content.finalSubagent;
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
    if (task.status === 'completed') {
      return { status: 'completed', text: reportOf(task.result) };
    }

    return {
      status: task.status === 'failed' ? 'failed' : 'stopped',
      text: null,
    };
  }
}
