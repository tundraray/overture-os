import {
  type CliCallOutcome,
  type CliRequest,
  type CliTurn,
  type ToolOutcome,
} from '@overture-os/contracts';
import type { StoredToolResult } from '@overture-os/db';
import type { StepContext } from '@overture-os/runtime';

import { APP_FUNCTION_TIMEOUT_MS } from '../../apps';
import { endingText } from '../../model';
import { checkAction, refusedRun, STEP_RESERVE_MS } from '../../plugin-actions';
import {
  agentOwner,
  type ActionCall,
  type AnswerCall,
  type CallState,
  type HistoryContent,
} from '../../session';
import {
  argsJsonSchema,
  failedEnding,
  isLocalAction,
  pluginActionPair,
  type ActionTool,
  type CallEnding,
  type ConfirmContext,
  type ResolvedCall,
  type ToolExecution,
} from '../../tools';
import {
  actionToolsOf,
  endingOf,
  isReadOnlyRun,
  projectOpenTo,
  turnWorkOf,
} from '../base';

import type { RunningCli } from './attached-turn';
import type { CliAgent } from './cli-agent';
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
 * the events of the turn: written, checked as any call of an action, run and answered. What
 * became of a call is read from its records, so a later step goes on from there: one that was sent is never sent again,
 * and one that was not goes on only while the CLI still asks for it.
 */
export class ActionCalls {
  private readonly calls: Map<string, CliActionCall>;
  /** The requests of the last batch by the ids of their calls; empty until the first one. */
  private requested: ReadonlyMap<string, ActionRequest> = new Map();
  /** The calls whose outcome the computer took over the present attachment. */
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

  /** The actions of the enabled plugins; none in a project closed to the user. */
  async offered(): Promise<NonNullable<CliTurn['start']>['actions']> {
    if (!(await projectOpenTo(this.agent, this.ctx))) return [];

    return (await this.tools()).map((tool) => ({
      name: tool.name,
      description: tool.description,
      argsSchema: argsJsonSchema(tool),
    }));
  }

  /** Leads every call the CLI waits for and closes those it gave up. */
  settle(requests: readonly CliRequest[]): void {
    this.requested = new Map(
      requests.flatMap((request) =>
        request.kind === 'action' ? [[request.callId, request] as const] : [],
      ),
    );

    if (this.leaves) return;

    for (const request of this.requested.values()) {
      if (!this.answered.has(request.callId)) {
        this.lead(request.callId, () => this.follow(request));
      }
    }

    for (const call of this.calls.values()) {
      if (call.result === null && !this.requested.has(call.callId)) {
        this.lead(call.callId, async () => {
          await this.close(call, failedEnding(call));
        });
      }
    }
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

    await this.agent.callRecords.closeActions(
      this.agent.caller,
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

  /** Checks a call that was not sent and runs it; `undefined` — it stays open. */
  private async decide(
    request: ActionRequest,
    known: CliActionCall | undefined,
  ): Promise<CallResult | undefined> {
    const { callId } = request;
    const tools = await this.tools();
    const tool = tools.find(({ name }) => name === request.action) ?? null;
    const call = known ?? (await this.open(request, tool));
    if (call === undefined) return undefined;

    const caller = {
      ...this.agent.caller,
      ...(await turnWorkOf(this.agent, this.ctx, [])),
    };

    const verdict = checkAction({
      tool,
      projectOpen: await projectOpenTo(this.agent, this.ctx),
      args: request.args,
      source: { kind: 'cli', readOnlyRun: isReadOnlyRun(caller) },
    });

    if (verdict.kind === 'refuse') {
      const now = new Date();
      return this.close(call, endingOf(refusedRun(verdict), now, now));
    }

    const resolved = {
      callId,
      tool: verdict.tool,
      args: verdict.args,
      caller,
    };

    if (
      Date.now() + termMs(verdict.tool) >
      this.ctx.deadline - STEP_RESERVE_MS
    ) {
      this.leaves = true;
      return undefined;
    }
    // The CLI may have given the call up while it was being checked.
    if (!this.requested.has(callId)) return undefined;

    const startedAt = new Date();
    const execution = await this.run(resolved, verdict.tool.action.declared);
    if (execution === undefined) {
      this.leaves = true;
      return undefined;
    }

    return this.close(
      call,
      endingOf(execution, startedAt, new Date()),
      execution.kind === 'done' ? execution.stored : undefined,
    );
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
        { kind: 'action_call', content: { call } },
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

  /**
   * Runs the call; a changing one leaves its intent first, so it is never sent again. `undefined` — it was not sent or its
   * answer is lost.
   */
  private async run(
    call: ResolvedCall,
    { changes }: ActionTool['action']['declared'],
  ): Promise<ToolExecution | undefined> {
    const { runner } = this.agent;
    const context = this.contextOf(call);
    if (!changes) return ended(await runner.runOutside(call, context));

    const send = await runner.sendUnasked(call, context, undefined);
    return send.kind === 'sent' ? ended(send.execution) : undefined;
  }

  private contextOf({ tool }: ResolvedCall): ConfirmContext {
    return {
      taskId: this.ctx.taskId,
      signal: AbortSignal.any([this.ctx.signal, this.over.signal]),
      logger: this.ctx.logger,
      deadline: this.ctx.deadline,
      description: this.description,
      guard: (work) => this.ctx.guard(work),
      yieldSlot: () => this.ctx.yieldSlot(),
      authRequiredServers: new Set(),
      signInHolds: this.agent.cardHolds,
      toEnd: false,
      ...(isLocalAction(tool)
        ? { installationId: this.cli.installationId, placeId: this.cli.placeId }
        : {}),
    };
  }

  /** Closes the call with its result; `undefined` — it is closed already, or the turn is over. */
  private async close(
    call: CliActionCall,
    ending: CallEnding,
    stored?: StoredToolResult,
  ): Promise<CallResult | undefined> {
    const { callId } = call;

    const result = await this.write(async () => {
      const closed = await this.agent.callRecords.close(
        this.agent.caller,
        call,
        ending,
      );

      if (closed !== undefined && stored !== undefined) {
        await this.agent.callRecords.storeResult(
          this.ctx.taskId,
          callId,
          stored,
        );
      }

      return closed?.content;
    });

    if (result === undefined) {
      this.leaves = true;
      return undefined;
    }

    this.calls.set(callId, { ...call, result });

    this.ctx.logger.info('action of a cli closed', {
      agentId: this.ctx.taskId,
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
    if (!this.requested.has(callId)) return;

    const ownerId = agentOwner(this.ctx);

    const stored = await this.agent.resultRows.findForRun({
      callId,
      taskId: this.ctx.taskId,
      ownerId,
    });

    const given = await this.agent.turns.answer(
      { ownerId, installationId: this.cli.installationId },
      {
        turnId: this.cli.turn.id,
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
      this.ctx.signal,
    );

    if (given !== 'undelivered') this.answered.add(callId);
  }

  /** The actions of the plugins that are on now. */
  private async tools(): Promise<ActionTool[]> {
    return actionToolsOf(
      this.agent,
      await this.agent.library.listVisible(agentOwner(this.ctx)),
    );
  }

  /** Writes what the readers see at once; `undefined` — the turn is over or the step is no longer current. */
  private async write<T>(work: () => Promise<T>): Promise<T | undefined> {
    const written = await this.ctx.guard(async () => {
      if (this.over.signal.aborted) return undefined;

      const value = await work();
      await tellEntries(this.agent, this.ctx);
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
  if (execution.kind === 'background') {
    throw new Error('An action of a plugin runs in no background');
  }

  return execution.kind === 'aborted' ? undefined : execution;
}
