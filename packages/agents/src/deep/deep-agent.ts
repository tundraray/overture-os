import {
  CHILD_FINISHED_KIND,
  type ChildFinishedPayload,
  ChildFinishedPayloadSchema,
  TASK_TOOL,
  ToolOutcomeSchema,
} from '@overture-os/contracts';
import { DocumentsRepository } from '@overture-os/db';
import { isFinished, type StepContext } from '@overture-os/runtime';
import { Inject } from '@nestjs/common';

import { type AgentTask, BaseAgent } from '../agent/base-agent';
import { withCoreAgentPolicy } from '../agent/core-policy';
import { reportOf } from '../agent/step/deliver';
import type {
  CallClosing,
  Delegation,
  DelegationInput,
  FinalAnswer,
  FinalSubagentReport,
} from '../agent/step/delegation';
import type { TurnAnswer, TurnEnd } from '../agent/step/model-step';
import type { CallState } from '../session/call-state';
import type { SessionTool } from '../tools/tool-registry';
import type { TaskArgs } from './delegation-rules';
import type { AgentTool } from '../tools/tool';
import {
  createDelegations,
  createTaskTool,
  type Delegations,
  type TaskCall,
} from './task-delegation';
import { agentOwner } from '../agent/agent-state';

const { refused } = ToolOutcomeSchema.enum;

/** `task`, the deep agent's own tool (design-task.md KD-6): its calls run through the tool step, never alone. */
const TASK_TOOL_OF_KIND: readonly AgentTool[] = [createTaskTool()];

/** The notice of an answer that ends the run without a report document (self-learning design-notepad.md KD-4). */
export const REPORT_DOCUMENT_NOTICE =
  'You cannot finish yet: this run has no report document written since it started or was continued. ' +
  'Write the full result as a notepad document marked as the report, a large one in parts; then end with a short message that names the document.';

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
  /** `task` (`TASK_TOOL_OF_KIND`). */
  override get kindOwnTools(): readonly AgentTool[] {
    return TASK_TOOL_OF_KIND;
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
  ): Promise<CallClosing[]> {
    if (calls.length === 0) return [];
    const results = await this.delegations.closings(
      { taskId: ctx.taskId, ownerId: agentOwner(ctx), logger: ctx.logger },
      calls,
      finishedChildren(ctx),
    );
    return results.map(
      (result): CallClosing =>
        () =>
          this.delegations.close(ctx.taskId, result),
    );
  }

  override delegates(tool: Pick<SessionTool, 'kind' | 'name'>): boolean {
    return tool.kind === 'own' && tool.name === TASK_TOOL;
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
   * The shared end of turn first; a `complete` then also needs a report document written since the run's last
   * start or continuation (KD-4), else a notice asks for one. A step that continues the run never has one: its
   * `continued` event is not written yet. Each notice is a turn, so `maxTurns` still bounds the run.
   */
  override async endOfTurn(
    ctx: StepContext,
    answer: TurnAnswer,
  ): Promise<TurnEnd> {
    const end = await super.endOfTurn(ctx, answer);
    if (end.ending.kind !== 'complete') return end;
    const document = answer.continues
      ? undefined
      : await this.documentRows.latestReport(ctx.taskId);
    if (document !== undefined)
      return { ...end, ending: { ...end.ending, document } };
    ctx.logger.info('deep agent reminded of the report document', {
      agentId: ctx.taskId,
      rootId: ctx.rootId,
      ownerId: ctx.ownerId,
      stepNo: ctx.stepNo,
    });
    return { ...end, ending: { kind: 'notice', text: REPORT_DOCUMENT_NOTICE } };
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
