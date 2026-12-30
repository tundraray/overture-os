import { randomUUID } from 'node:crypto';

import type { Logger } from '@overture-os/common';
import {
  type ActionAvailability,
  AgentMessageKindSchema,
  type PluginAction,
  type PluginKey,
  pluginServer,
  TaskStatusSchema,
  TRAINER_TASK_TYPE,
} from '@overture-os/contracts';
import {
  Db,
  MessagesRepository,
  RuntimeTasksRepository,
  SendKeysRepository,
  ToolResultsRepository,
} from '@overture-os/db';
import { Inbox, type Task, TaskControl } from '@overture-os/runtime';
import { Inject, Injectable } from '@nestjs/common';

import {
  type AccessAudit,
  type PluginActionCallEntry,
  pluginActionCallEntry,
} from '../access-gate';
import { pressedCallOf } from '../agent/step/deliver';
import { endingOf } from '../agent/step/tool-step';
import { ACCESS_AUDIT, AGENTS_LOGGER, MASK_SECRETS } from '../agents.tokens';
import {
  actionAvailability,
  type ActionRefusal,
  checkAction,
  type ComputerFacts,
  NO_COMPUTER,
  PLUGIN_OFF_REFUSAL,
  refusedRun,
} from '../apps/action-check';
import type { AppFunctionRunAnswer } from '../apps/app-functions';
import { type CallAddress, callAddress } from '../apps/call-address';
import { LocalActionRuns } from '../apps/local-action-runs';
import { PluginActionTools } from '../apps/plugin-action-tools';
import { CallRecords } from '../session/call-records';
import { signalConversation } from '../session/conversation-signal';
import { History } from '../session/history';
import type { ActionCall } from '../session/history-entries';
import { messagePayload } from '../session/resume';
import { maskValue } from '../tools/results/large-result';
import { valueResult } from '../tools/results/value-result';
import type { ToolRunResult } from '../tools/tool';
import type { ActionTool } from '../tools/tool-registry';
import type {
  AnswerToolCall,
  PressRequest,
  ShownResult,
} from './agent-sessions';
import { agentNotFound, agentTask, asAgent } from './operation-support';
import { ViewOperations } from './view-operations';

const { action_call: actionCall } = AgentMessageKindSchema.enum;

/** An action of a shipped plugin as one user has it. */
export interface ActionTarget {
  readonly appId: string;
  readonly plugin: { readonly key: PluginKey; readonly name: string };
  /** The user turned the plugin on. */
  readonly enabled: boolean;
  readonly action: PluginAction;
}

/** The call a press makes. */
type PressedCall = ActionCall & { readonly args: Record<string, unknown> };

/** What became of a press: in the queue, open, or closed with the whole value the action gave, if it gave one. */
export type PressView =
  | { readonly call: null; readonly result: null }
  | { readonly call: AnswerToolCall; readonly result: null }
  | {
      readonly call: AnswerToolCall;
      readonly result: ShownResult;
      readonly value?: unknown;
    };

/** Where the user has the plugin open: a conversation, a new chat of a project, or neither. */
export type ActionPlace =
  | { readonly kind: 'conversation'; readonly rootId: string }
  | { readonly kind: 'project'; readonly projectId: string }
  | { readonly kind: 'none' };

/** The user in a place of his client; `installationId` — the computer he is on, `null` — the web. */
export interface ActionClient {
  readonly ownerId: string;
  readonly place: ActionPlace;
  readonly installationId: string | null;
}

/** A read of the plugin's tab. */
export interface ActionRead extends ActionClient {
  readonly args: Record<string, unknown>;
  readonly signal: AbortSignal;
}

/** The action's one tool, which holds its schema and the name its calls carry. */
function toolOf(
  tools: Pick<PluginActionTools, 'toolsOf'>,
  { appId, plugin, action }: ActionTarget,
): ActionTool {
  const [tool] = tools.toolsOf(appId, {
    key: plugin.key,
    pluginName: plugin.name,
    actions: [action],
  });
  return tool;
}

/** How a read of a plugin's screen ended, as the feed would say it of a call. */
function readEnding(
  answer: ActionRefusal | AppFunctionRunAnswer,
): Pick<PluginActionCallEntry, 'outcome' | 'reason'> {
  switch (answer.kind) {
    case 'refuse':
      return { outcome: 'refused', reason: answer.reason };
    case 'value':
      return { outcome: valueResult(answer.value).outcome };
    default:
      return { outcome: 'tool_error' };
  }
}

const runKey = ({ agentId, callId }: PressRequest) => `${agentId}/${callId}`;

/**
 * The actions the user himself calls from a plugin's tab: the press of a button and the reads of its screen. A press
 * is known by the `callId` its client chose: a changing action goes into the conversation's queue, a reading one runs
 * at once. The caller has found the conversation among those the owner sees, so its project is open to him.
 */
@Injectable()
export class ActionOperations {
  private readonly logger: Logger;
  /** The reading presses that run now: a repeated request waits for the same run. */
  private readonly running = new Map<string, Promise<void>>();

  constructor(
    @Inject(Db) private readonly db: Db,
    @Inject(TaskControl) private readonly tasks: Pick<TaskControl, 'get'>,
    @Inject(Inbox)
    private readonly inbox: Pick<Inbox, 'enqueue' | 'listPending'>,
    @Inject(SendKeysRepository) private readonly sendKeys: SendKeysRepository,
    /** Holds the conversation's row and sends its events. */
    @Inject(RuntimeTasksRepository)
    private readonly taskRows: Pick<
      RuntimeTasksRepository,
      'updateGuarded' | 'notify'
    >,
    @Inject(ToolResultsRepository)
    private readonly resultRows: Pick<ToolResultsRepository, 'findForRun'>,
    @Inject(MessagesRepository)
    private readonly messageRows: Pick<MessagesRepository, 'lastSentFrom'>,
    @Inject(History) private readonly history: Pick<History, 'append'>,
    @Inject(CallRecords) private readonly callRecords: CallRecords,
    @Inject(PluginActionTools) private readonly actionTools: PluginActionTools,
    @Inject(LocalActionRuns)
    private readonly localRuns: Pick<LocalActionRuns, 'computer' | 'projectOf'>,
    @Inject(ViewOperations) private readonly views: ViewOperations,
    /** Gets the records of what closes no call: a press refused before it began and the reads of a screen. */
    @Inject(ACCESS_AUDIT) private readonly audit: AccessAudit,
    @Inject(MASK_SECRETS) private readonly mask: (text: string) => string,
    @Inject(AGENTS_LOGGER) logger: Logger,
  ) {
    this.logger = logger.child({ service: 'agents.actions' });
  }

  /** What became of the press; `undefined` — the conversation knows none, or it is a reading one that still runs. */
  async pressed(request: PressRequest): Promise<PressView | undefined> {
    const { agentId, ownerId, callId } = request;
    // The queue first: a step that takes the press in between writes its call in the same commit.
    const queued = await this.inbox.listPending(agentId, ownerId);
    if (queued.some((message) => pressedCallOf(message)?.callId === callId))
      return { call: null, result: null };
    const press = await this.views.press(request);
    if (press === undefined) return undefined;
    const { call, result } = press;
    if (result === null) return { call, result };
    const stored = await this.resultRows.findForRun({
      callId,
      taskId: agentId,
      ownerId,
    });
    return {
      call,
      result,
      ...(stored === undefined ? {} : { value: stored.value }),
    };
  }

  /** As {@link pressed} for a repeated request: the end of a reading press that still runs is waited for. */
  async repeated(request: PressRequest): Promise<PressView | undefined> {
    await this.running.get(runKey(request));
    return this.pressed(request);
  }

  /**
   * Takes a press: a changing action is in the conversation's queue, a reading one has run when it resolves. `false` —
   * the plugin is off, and nothing was done. A training takes no press: `AGENT_NOT_FOUND`. `installationId` — the
   * computer the press was made on, `null` — the web: a local action keeps it, and one pressed where it may not run is
   * closed with the refusal at once.
   */
  async press(
    request: PressRequest,
    target: ActionTarget,
    args: Record<string, unknown>,
    installationId: string | null,
  ): Promise<boolean> {
    const task = await agentTask(this.tasks, request.agentId, request.ownerId);
    if (task.type === TRAINER_TASK_TYPE) throw agentNotFound(request.agentId);
    if (!target.enabled) {
      const { agentId, ownerId, callId } = request;
      await this.record(ownerId, target, {
        outcome: 'refused',
        reason: PLUGIN_OFF_REFUSAL.reason,
        callId,
        place: { threadId: agentId, agentId, source: 'button' },
        args,
      });
      return false;
    }
    const tool = toolOf(this.actionTools, target);
    const { action } = target;
    const client: ActionClient = {
      ownerId: request.ownerId,
      place: { kind: 'conversation', rootId: request.agentId },
      installationId,
    };
    const address =
      action.executor === 'local' ? await this.addressOf(client) : null;
    const call: PressedCall = {
      callId: request.callId,
      tool: tool.name,
      server: null,
      args,
      action: tool.action.called,
      ...(address?.kind === 'computer'
        ? { installationId: address.installationId }
        : {}),
    };
    await (action.changes && address?.kind !== 'none'
      ? this.enqueue(request, task, call)
      : this.runOnce(request, target, call, async () =>
          address === null
            ? NO_COMPUTER
            : this.computerAt(client, address, [action]),
        ));
    return true;
  }

  /** Which of the actions of the plugins that are on run now for the user in this place. */
  async availabilityFor(
    client: ActionClient,
    actions: readonly PluginAction[],
  ): Promise<(action: PluginAction) => ActionAvailability> {
    const computer = await this.computerFor(client, actions);
    return (action) =>
      actionAvailability(action, { projectOpen: true, computer });
  }

  /** The value a reading action gives to the plugin's screen, with no conversation needed and no row in the feed. */
  async read(
    target: ActionTarget,
    request: ActionRead,
  ): Promise<ActionRefusal | AppFunctionRunAnswer> {
    const { ownerId, args } = request;
    const callId = randomUUID();
    const answer = await this.runRead(target, request, callId);
    await this.record(ownerId, target, {
      ...readEnding(answer),
      callId,
      place: { appId: target.appId },
      args,
    });
    return answer;
  }

  private async runRead(
    target: ActionTarget,
    { args, signal, ...client }: ActionRead,
    callId: string,
  ): Promise<ActionRefusal | AppFunctionRunAnswer> {
    const { appId, action } = target;
    const { ownerId, place } = client;
    const asked = target.enabled
      ? await this.computerFor(client, [action])
      : NO_COMPUTER;
    // A read outside projects has no folder to read, where the list of actions only says nothing of it.
    const computer = { ...asked, projectId: asked.projectId ?? null };
    const refusal = this.refusalOf(target, args, computer);
    if (refusal !== null) return refusal;
    const rootId = place.kind === 'conversation' ? place.rootId : null;
    const { address, projectId } = computer;
    return this.actionTools.read(
      { appId, action, ownerId, args, signal },
      address.kind === 'computer' && projectId !== null
        ? {
            kind: 'computer',
            installationId: address.installationId,
            callId,
            projectId,
            threadId: rootId,
          }
        : {
            kind: 'server',
            context:
              rootId === null
                ? null
                : await this.actionTools.conversationContext(rootId),
          },
    );
  }

  /** The computer a local action the user calls goes to. */
  private async addressOf({
    place,
    installationId,
  }: ActionClient): Promise<CallAddress> {
    return callAddress({
      kind: 'client',
      installationId,
      lastMessages:
        place.kind === 'conversation'
          ? await this.messageRows.lastSentFrom(place.rootId)
          : [],
    });
  }

  /** What the computer says of the actions, asked only when one of them runs there. */
  private async computerFor(
    client: ActionClient,
    actions: readonly PluginAction[],
  ): Promise<ComputerFacts> {
    const local = actions.filter(({ executor }) => executor === 'local');
    return local.length === 0
      ? NO_COMPUTER
      : this.computerAt(client, await this.addressOf(client), local);
  }

  private async computerAt(
    { ownerId, place }: ActionClient,
    address: CallAddress,
    actions: readonly PluginAction[],
  ): Promise<ComputerFacts> {
    return this.localRuns.computer({
      ownerId,
      address,
      projectId: await this.projectOf(place),
      actions: actions.map(({ name }) => name),
    });
  }

  private async projectOf(
    place: ActionPlace,
  ): Promise<ComputerFacts['projectId']> {
    switch (place.kind) {
      case 'conversation':
        return this.localRuns.projectOf(place.rootId);
      case 'project':
        return place.projectId;
      case 'none':
        return undefined;
    }
  }

  /** Puts the press in the queue together with its key; a key already taken leaves the first press as it is. */
  private async enqueue(
    { agentId, ownerId, callId }: PressRequest,
    task: Task,
    call: ActionCall,
  ): Promise<void> {
    // A root has no parent: the mark says only that the root was stopped.
    const { resume } = messagePayload('', task);
    await this.db.transaction(async () => {
      if (!(await this.sendKeys.claim(ownerId, callId))) return;
      await asAgent(
        this.inbox.enqueue({
          recipientId: agentId,
          ownerId,
          kind: actionCall,
          payload: { call, ...(resume === undefined ? {} : { resume }) },
          revive: true,
        }),
      );
    });
  }

  /** Runs a reading press or closes a refused one, or joins the run of the same one. */
  private runOnce(
    request: PressRequest,
    target: ActionTarget,
    call: PressedCall,
    askComputer: () => Promise<ComputerFacts>,
  ): Promise<void> {
    const key = runKey(request);
    const running = this.running.get(key);
    if (running !== undefined) return running;
    const run = this.runNow(request, target, call, askComputer).finally(() =>
      this.running.delete(key),
    );
    this.running.set(key, run);
    return run;
  }

  /**
   * Runs the action to its end, whether or not its client still waits, then writes the press closed: an open call
   * never stands in the history, so a step that runs beside it does not take it up, and the conversation is not woken.
   */
  private async runNow(
    request: PressRequest,
    target: ActionTarget,
    call: PressedCall,
    askComputer: () => Promise<ComputerFacts>,
  ): Promise<void> {
    const { agentId, ownerId, callId } = request;
    const startedAt = new Date();
    const refusal = this.refusalOf(target, call.args, await askComputer());
    const execution: ToolRunResult =
      refusal !== null
        ? refusedRun(refusal)
        : await this.actionTools.launch({
            appId: target.appId,
            action: target.action,
            ownerId,
            rootId: agentId,
            callId,
            args: call.args,
            signal: new AbortController().signal,
            pressed: true,
            installationId: call.installationId,
          });
    const finishedAt = new Date();
    const written = await this.db.transaction(async () => {
      if (!(await this.sendKeys.claim(ownerId, callId))) return false;
      // Held as a step's commit holds it, so the entries of the two follow one another.
      const held = await this.taskRows.updateGuarded(
        { taskId: agentId, from: TaskStatusSchema.options },
        {},
      );
      if (held === undefined || held.deletedAt !== null)
        throw agentNotFound(agentId);
      await this.history.append(agentId, [
        { kind: 'action_call', content: { source: 'button', call } },
      ]);
      await this.callRecords.close(
        { agentId, rootId: agentId, ownerId },
        { ...call, origin: { kind: 'button' } },
        endingOf(execution, startedAt, finishedAt),
      );
      if (execution.kind === 'done' && execution.stored !== undefined)
        await this.callRecords.storeResult(agentId, callId, execution.stored);
      await signalConversation(this.taskRows, {
        ownerId,
        event: {
          type: 'change',
          data: { threadId: agentId, kind: 'entries', agentId },
        },
      });
      return true;
    });
    this.logger.info('pressed action finished', {
      rootId: agentId,
      ownerId,
      callId,
      tool: call.tool,
      outcome: execution.kind === 'done' ? execution.outcome : execution.kind,
      reason: execution.kind === 'refused' ? execution.reason : null,
      written,
      durationMs: finishedAt.getTime() - startedAt.getTime(),
    });
  }

  /** Why a reading action the user calls does not run; `null` — it runs. */
  private refusalOf(
    target: ActionTarget,
    args: Record<string, unknown>,
    computer: ComputerFacts,
  ): ActionRefusal | null {
    const verdict = checkAction({
      tool: target.enabled ? toolOf(this.actionTools, target) : null,
      projectOpen: true,
      computer,
      args,
      source: { kind: 'button' },
      consent: 'approved',
    });
    return verdict.kind === 'refuse' ? verdict : null;
  }

  /** The audit record of an action that closed no call of the history. */
  private record(
    ownerId: string,
    { plugin, action }: ActionTarget,
    ended: Pick<PluginActionCallEntry, 'outcome' | 'reason'> &
      Omit<PluginActionCallEntry['after'], 'basis'>,
  ): Promise<void> {
    return this.audit(
      pluginActionCallEntry({
        ...ended,
        ownerId,
        pair: { server: pluginServer(plugin.key), tool: action.name },
        reason: ended.reason,
        args: maskValue(ended.args, this.mask),
        basis: null,
      }),
    );
  }
}
