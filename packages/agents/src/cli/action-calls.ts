import {
  type CliCallOutcome,
  type CliRequest,
  type CliTurn,
  type ToolOutcome,
  ToolOutcomeSchema,
} from '@overture-os/contracts';
import type { StoredToolResult } from '@overture-os/db';
import { isFinished, type StepContext } from '@overture-os/runtime';

import { agentOwner } from '../agent/agent-state';
import { attendanceOf, messageMarksOf } from '../agent/step/offered-tools';
import { endingOf, grantFactsOf } from '../agent/step/tool-step';
import { actionToolsOf, projectOpenTo } from '../agent/step/turn-tools';
import {
  actionAvailability,
  checkAction,
  type ComputerFacts,
  NO_COMPUTER,
  refusedRun,
} from '../apps/action-check';
import { APP_FUNCTION_TIMEOUT_MS } from '../apps/app-function-rules';
import { callAddress } from '../apps/call-address';
import { STEP_RESERVE_MS } from '../apps/local-action-runs';
import { endingText } from '../model/provider-messages';
import {
  type CallDecision,
  type CallEnding,
  failedEnding,
} from '../session/call-records';
import type { CallState } from '../session/call-state';
import type {
  ActionCall,
  AnswerCall,
  HistoryContent,
  ToolGrant,
} from '../session/history-entries';
import { ConfirmationResolutionSchema } from '../session/task-tree';
import type { ResolvedCall } from '../tools/call-check';
import { pluginActionPair } from '../tools/plugin-action';
import type { ToolExecution } from '../tools/tool-execution';
import type { ConfirmContext } from '../tools/tool-runner';
import {
  type ActionTool,
  argsJsonSchema,
  isLocalAction,
} from '../tools/tool-registry';
import type { RunningCli } from './attached-turn';
import type { CliAgent } from './cli-agent';
import { askedRequests, askOnComputer, type OpenCards } from './request-cards';
import { tellEntries } from './tell-entries';

type ActionRequest = Extract<CliRequest, { kind: 'action' }>;
type CallResult = HistoryContent<'tool_result'>;

/** A call of an action the CLI made. */
type CliActionCall = AnswerCall &
  Pick<CallState, 'origin' | 'sentAt' | 'result'>;

/** What the CLI is told of a call's end. */
const OUTCOMES: Readonly<Record<ToolOutcome, CliCallOutcome>> = {
  success: 'success',
  empty: 'success',
  tool_error: 'error',
  auth_required: 'error',
  transport_failure: 'error',
  recorded: 'success',
  refused: 'refused',
  rejected: 'refused',
  interrupted: 'interrupted',
  unknown: 'unknown',
};

/** How long the action may work. */
const termMs = ({ action: { declared } }: ActionTool): number =>
  declared.executor === 'local'
    ? declared.timeoutSeconds * 1000
    : APP_FUNCTION_TIMEOUT_MS;

/**
 * The calls of the plugins' actions a CLI makes, while a step is attached to its turn. Each is led on its own, beside
 * the events of the turn: written, checked as any call of an action, asked about if it has to be, run and answered. What
 * became of a call is read from its records, so a later step goes on from there: one that was sent is never sent again,
 * and one that was not goes on only while the CLI still asks for it.
 */
export class ActionCalls {
  private readonly calls: Map<string, CliActionCall>;
  /** The requests of the last batch by the ids of their calls; empty until the first one. */
  private requested: ReadonlyMap<string, ActionRequest> = new Map();
  /** The calls whose outcome was sent over the present attachment. */
  private answered = new Set<string>();
  /** The calls being led now. */
  private readonly led = new Set<string>();
  private readonly works: Promise<void>[] = [];
  /** Aborted when the turn is closed: nothing is written or run for it any more. */
  private readonly over = new AbortController();
  /** The step has to end: it has no time left for an action, is no longer current, or a call broke. */
  private leaves = false;

  constructor(
    private readonly agent: CliAgent,
    private readonly ctx: StepContext,
    private readonly cli: RunningCli,
    private readonly description: string,
    calls: readonly CallState[],
    /** Hears that a call is led no more. */
    private readonly changed: () => void,
  ) {
    this.calls = new Map(
      calls
        .filter(({ origin }) => origin.kind === 'cli')
        .map((call) => [call.callId, call]),
    );
  }

  /** A call is being led: the step stays with the turn. */
  get busy(): boolean {
    return this.led.size > 0;
  }

  get leaving(): boolean {
    return this.leaves;
  }

  /** The actions of the enabled plugins that run on the CLI's computer, in the folder of the conversation. */
  async offered(): Promise<NonNullable<CliTurn['start']>['actions']> {
    const { agent, ctx } = this;
    const tools = await this.tools();
    if (tools.length === 0) return [];
    const facts = {
      projectOpen: await projectOpenTo(agent, ctx),
      computer: await this.computerOf(tools),
    };
    return tools
      .filter(
        ({ action }) => actionAvailability(action.declared, facts).available,
      )
      .map((tool) => ({
        name: tool.name,
        description: tool.description,
        argsSchema: argsJsonSchema(tool),
      }));
  }

  /** Leads every call the CLI waits for, but those whose card waits for the user, and closes those it gave up. */
  settle(requests: readonly CliRequest[], cards: OpenCards): void {
    this.requested = new Map(
      requests.flatMap((request) =>
        request.kind === 'action' ? [[request.callId, request] as const] : [],
      ),
    );
    if (this.leaves) return;
    for (const request of this.requested.values())
      if (!cards.has(request.requestId) && !this.answered.has(request.callId))
        this.lead(request.callId, () => this.follow(request));
    for (const call of this.calls.values())
      if (call.result === null && !this.requested.has(call.callId))
        this.lead(call.callId, () => this.withdraw(call));
  }

  /** The attachment ended: what the CLI waits for now, and whether it got the last outcomes, is not known. */
  detached(): void {
    this.requested = new Map();
    this.answered = new Set();
  }

  /**
   * Closes the open calls in the transaction that closes the turn, and stops those that run. `stopped` — by the user;
   * otherwise nobody knows how a sent one ended.
   */
  async end(stopped: boolean): Promise<void> {
    this.over.abort();
    const { agent } = this;
    await agent.callRecords.closeActions(
      agent.caller,
      stopped ? 'stopped' : 'failed',
    );
  }

  /** Resolves when no call is led any more; rejects with what broke one. */
  async finished(): Promise<void> {
    await Promise.allSettled(this.works);
    await Promise.all(this.works);
  }

  private lead(callId: string, work: () => Promise<void>): void {
    if (this.led.has(callId)) return;
    this.led.add(callId);
    const led = work().finally(() => this.led.delete(callId));
    this.works.push(led);
    void led
      .catch(() => {
        this.leaves = true;
      })
      .then(this.changed);
  }

  private async follow(request: ActionRequest): Promise<void> {
    const known = this.calls.get(request.callId);
    const result =
      known?.result ??
      (known !== undefined && known.sentAt !== null
        ? await this.close(known, failedEnding(known))
        : await this.decide(request, known));
    if (result !== undefined) await this.answer(request, result);
  }

  /** Decides a call that was not sent and carries the decision out; `undefined` — it stays open. */
  private async decide(
    request: ActionRequest,
    known: CliActionCall | undefined,
  ): Promise<CallResult | undefined> {
    const { agent, ctx } = this;
    const { callId } = request;
    const tools = await this.tools();
    const tool = tools.find(({ name }) => name === request.action) ?? null;
    const call = known ?? (await this.open(request, tool));
    if (call === undefined) return undefined;
    const question = known && (await this.questionOf(callId));
    if (question !== undefined && !isFinished(question.status))
      return undefined;
    const answered =
      question?.status === 'completed'
        ? ConfirmationResolutionSchema.parse(question.result)
        : undefined;
    const decision = answered && { approved: answered.approve };
    if (answered?.approve === false)
      return this.close(
        call,
        {
          outcome: ToolOutcomeSchema.enum.rejected,
          ...(answered.comment === undefined
            ? {}
            : { resultText: answered.comment }),
        },
        { decision },
      );

    const { scheduleId } = await messageMarksOf(agent, ctx, []);
    const caller = {
      ...agent.caller,
      attendance: await attendanceOf(agent, scheduleId),
    };
    const verdict = checkAction({
      tool,
      projectOpen: await projectOpenTo(agent, ctx),
      computer:
        tool !== null && isLocalAction(tool)
          ? await this.computerOf([tool])
          : NO_COMPUTER,
      args: request.args,
      source: { kind: 'cli' },
      consent:
        answered === undefined
          ? await grantFactsOf(agent, caller, pluginActionPair(request.action))
          : 'approved',
    });
    if (verdict.kind === 'refuse') {
      const now = new Date();
      return this.close(call, endingOf(refusedRun(verdict), now, now), {
        decision,
      });
    }
    const resolved = {
      callId,
      tool: verdict.tool,
      args: verdict.args,
      caller,
    };
    if (verdict.kind === 'ask') {
      await this.ask(request, resolved, tools);
      return undefined;
    }
    if (Date.now() + termMs(verdict.tool) > ctx.deadline - STEP_RESERVE_MS) {
      this.leaves = true;
      return undefined;
    }
    // The CLI may have given the call up while it was being checked.
    if (!this.requested.has(callId)) return undefined;
    const startedAt = new Date();
    const execution = await this.run(
      resolved,
      answered &&
        (answered.allowInConversation === true
          ? { grant: { kind: 'conversation' } }
          : {}),
      verdict.grant,
    );
    if (execution === undefined) {
      this.leaves = true;
      return undefined;
    }
    return this.close(call, endingOf(execution, startedAt, new Date()), {
      stored: execution.kind === 'done' ? execution.stored : undefined,
    });
  }

  /** Writes the call the CLI asks for; `undefined` — the turn is over. */
  private open(
    { callId, action, args }: ActionRequest,
    tool: ActionTool | null,
  ): Promise<CliActionCall | undefined> {
    const pair = pluginActionPair(action);
    if (pair === null) throw new Error(`${action} is no action of a plugin`);
    const { server, tool: title } = pair;
    const key = server.slice(server.indexOf(':') + 1);
    const call: ActionCall = {
      callId,
      tool: action,
      server: null,
      args,
      // The record of a plugin that is off is not read: its names are its keys.
      action: tool?.action.called ?? { plugin: { key, name: key }, title },
      ...(tool !== null && isLocalAction(tool)
        ? { installationId: this.cli.installationId }
        : {}),
    };
    return this.write(async () => {
      await this.agent.history.append(this.ctx.taskId, [
        { kind: 'action_call', content: { source: 'cli', call } },
      ]);
      const opened: CliActionCall = {
        ...call,
        origin: { kind: 'cli' },
        sentAt: null,
        result: null,
      };
      this.calls.set(callId, opened);
      return opened;
    });
  }

  private async ask(
    { requestId }: ActionRequest,
    call: ResolvedCall,
    tools: readonly ActionTool[],
  ): Promise<void> {
    const { agent, ctx, cli } = this;
    const { callId } = call;
    const card = await agent.runner.confirmationRequest(
      call,
      this.contextOf(call),
      tools,
    );
    if (card.kind !== 'request')
      throw new Error(`Call ${callId} of an action has no card`);
    const { kind, payload } = card.request;
    await this.write(async () => {
      const questionId = await askOnComputer(agent, ctx, cli, {
        requestId,
        kind,
        payload,
      });
      await agent.history.append(ctx.taskId, [
        { kind: 'tool_confirmation', content: { callId, questionId } },
      ]);
    });
  }

  /** Runs the call once; `approved` — by the user's decision; `undefined` — it was not sent or its answer is lost. */
  private async run(
    call: ResolvedCall,
    approved: { readonly grant?: ToolGrant } | undefined,
    grant: ToolGrant | undefined,
  ): Promise<ToolExecution | undefined> {
    const { runner } = this.agent;
    const context = this.contextOf(call);
    if (approved === undefined && grant === undefined)
      return ended(await runner.runOutside(call, context));
    const send =
      approved === undefined
        ? await runner.sendUnasked(call, context, undefined, grant)
        : await runner.sendConfirmed(call, context, approved);
    return send.kind === 'sent' ? ended(send.execution) : undefined;
  }

  private contextOf({ tool }: ResolvedCall): ConfirmContext {
    const { ctx, cli, description } = this;
    return {
      taskId: ctx.taskId,
      signal: AbortSignal.any([ctx.signal, this.over.signal]),
      logger: ctx.logger,
      deadline: ctx.deadline,
      description,
      guard: (work) => ctx.guard(work),
      yieldSlot: () => ctx.yieldSlot(),
      authRequiredServers: new Set(),
      toEnd: false,
      ...(isLocalAction(tool)
        ? { installationId: cli.installationId, placeId: cli.placeId }
        : {}),
    };
  }

  /** Closes a call the CLI no longer waits for, its card withdrawn; it never runs. */
  private async withdraw(call: CliActionCall): Promise<void> {
    const { agent, ctx } = this;
    const question = await this.questionOf(call.callId);
    if (question !== undefined && !isFinished(question.status))
      await this.write(() =>
        agent.control.stop(question.taskId, agentOwner(ctx)),
      );
    await this.close(call, failedEnding(call));
  }

  private async questionOf(callId: string) {
    const asked = await askedRequests(this.agent, this.ctx);
    return asked.find((each) => each.callId === callId)?.question;
  }

  /** Closes the call with its result; `undefined` — it is closed already, or the turn is over. */
  private async close(
    call: CliActionCall,
    ending: CallEnding,
    {
      decision,
      stored,
    }: {
      readonly decision?: CallDecision;
      readonly stored?: StoredToolResult;
    } = {},
  ): Promise<CallResult | undefined> {
    const { agent, ctx } = this;
    const { callId } = call;
    const result = await this.write(async () => {
      const closed = await agent.callRecords.close(
        agent.caller,
        call,
        ending,
        decision,
      );
      if (closed !== undefined && stored !== undefined)
        await agent.callRecords.storeResult(ctx.taskId, callId, stored);
      return closed?.content;
    });
    if (result === undefined) {
      this.leaves = true;
      return undefined;
    }
    this.calls.set(callId, { ...call, result });
    ctx.logger.info('action of a cli closed', {
      agentId: ctx.taskId,
      turnId: this.cli.turn.id,
      callId,
      tool: call.tool,
      outcome: result.outcome,
      reason: result.refusalReason,
    });
    return result;
  }

  /** Sends the CLI what the history holds of the call's end, so a repeated answer says the same. */
  private async answer(
    { requestId, callId }: ActionRequest,
    result: CallResult,
  ): Promise<void> {
    const { agent, ctx, cli } = this;
    if (!this.requested.has(callId)) return;
    this.answered.add(callId);
    const ownerId = agentOwner(ctx);
    const stored = await agent.resultRows.findForRun({
      callId,
      taskId: ctx.taskId,
      ownerId,
    });
    await agent.turns.answer(
      { ownerId, installationId: cli.installationId },
      {
        turnId: cli.turn.id,
        requestId,
        answer: {
          kind: 'action',
          outcome: OUTCOMES[result.outcome],
          text: endingText(
            { ...result, text: stored?.text ?? result.text },
            undefined,
          ),
        },
      },
      ctx.signal,
    );
  }

  /** The actions of the plugins that are on now. */
  private async tools(): Promise<ActionTool[]> {
    const { agent, ctx } = this;
    return actionToolsOf(
      agent,
      await agent.library.listVisible(agentOwner(ctx)),
    );
  }

  /** What the CLI's computer says of the local ones among the actions in the folder of the conversation. */
  private async computerOf(
    tools: readonly ActionTool[],
  ): Promise<ComputerFacts> {
    const { agent, ctx, cli } = this;
    const local = tools.filter(isLocalAction);
    if (local.length === 0) return NO_COMPUTER;
    return agent.localActions.computer({
      ownerId: agentOwner(ctx),
      address: callAddress({
        kind: 'cli',
        installationId: cli.installationId,
      }),
      projectId: undefined,
      placeId: cli.placeId,
      actions: local.map(({ action }) => action.declared.name),
    });
  }

  /** Writes what the readers see at once; `undefined` — the turn is over or the step is no longer current. */
  private async write<T>(work: () => Promise<T>): Promise<T | undefined> {
    const { agent, ctx } = this;
    const written = await ctx.guard(async () => {
      if (this.over.signal.aborted) return undefined;
      const value = await work();
      await tellEntries(agent, ctx);
      return value;
    });
    if (written.outcome === 'committed') return written.value;
    this.leaves = true;
    return undefined;
  }
}

/** How a run ended; `undefined` — the step was cut off or the turn closed while it ran. */
function ended(
  execution: Awaited<ReturnType<CliAgent['runner']['runOutside']>>,
): ToolExecution | undefined {
  if (execution.kind === 'background')
    throw new Error('An action of a plugin runs in no background');
  return execution.kind === 'aborted' ? undefined : execution;
}
