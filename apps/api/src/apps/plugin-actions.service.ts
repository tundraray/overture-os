import { Inject, Injectable } from '@nestjs/common';
import {
  actionAvailability,
  ActionOperations,
  type ActionTarget,
  type AppFunctionRunAnswer,
  ConversationOperations,
  type PressView,
} from '@overture-os/agents';
import type {
  ActionAvailability,
  ActionCallBody,
  ActionCallView,
  ActionUnavailableError,
  PluginAction,
  PluginActions,
} from '@overture-os/contracts';
import { ownedRoot } from '../chat/threads/owned-root';
import { httpError, httpErrorWith } from '../common/api-error';
import { LibraryService } from '../library/library.service';
import type { ShippedPlugin } from '../library/library.types';

/** The plugin's action by its name as the operations of `agents` take it; `undefined` — it declares none. */
function targetOf(
  { appId, key, name, enabled, actions }: ShippedPlugin,
  actionName: string,
): ActionTarget | undefined {
  const action = actions.find((candidate) => candidate.name === actionName);
  return action && { appId, plugin: { key, name }, enabled, action };
}

function availabilityOf(
  plugin: ShippedPlugin,
  action: PluginAction,
): ActionAvailability {
  if (!plugin.enabled) return { available: false, reason: 'plugin_off' };
  // A conversation whose project is closed to the user is a missing one, so a found one always has its project open.
  return actionAvailability(action, true);
}

/** The press in the form of the contract: its result with the time as a string. */
function toCallView(press: PressView): ActionCallView {
  if (press.result === null) return press;
  const { result } = press;
  return {
    ...press,
    result: { ...result, createdAt: result.createdAt.toISOString() },
  };
}

/**
 * The actions of the shipped plugins as the user calls them himself: the list of them, the press of a button in his
 * conversation and what became of it, and the reads of a plugin's screen. A missing, deleted or foreign conversation
 * is 404 THREAD_NOT_FOUND.
 */
@Injectable()
export class PluginActionsService {
  constructor(
    private readonly library: LibraryService,
    @Inject(ConversationOperations)
    private readonly conversationOps: ConversationOperations,
    @Inject(ActionOperations) private readonly actions: ActionOperations,
  ) {}

  async list(
    ownerId: string,
    threadId: string | undefined,
  ): Promise<PluginActions[]> {
    if (threadId !== undefined) await this.rootIdOf(ownerId, threadId);
    const plugins = await this.library.shippedPlugins(ownerId);
    return plugins.map((plugin) => ({
      ...plugin,
      actions: plugin.actions.map((action) => {
        const { name, title, description, inputs, changes } = action;
        return {
          name,
          title,
          description,
          inputs,
          changes,
          availability: availabilityOf(plugin, action),
        };
      }),
    }));
  }

  /**
   * Takes a press and answers its state; a repeat of its `callId` answers the state of the first one, whatever became of
   * the plugin since. An unavailable action and wrong arguments are the outcome of the call, not an error.
   */
  async press(
    ownerId: string,
    threadId: string,
    { callId, plugin: key, action, args }: ActionCallBody,
    installationId: string | null,
  ): Promise<ActionCallView> {
    const request = {
      agentId: await this.rootIdOf(ownerId, threadId),
      ownerId,
      callId,
    };
    const earlier = await this.actions.repeated(request);
    if (earlier !== undefined) return toCallView(earlier);
    const plugin = (await this.library.shippedPlugins(ownerId)).find(
      (candidate) => candidate.key === key,
    );
    const target = plugin && targetOf(plugin, action);
    if (target === undefined) throw httpError('ACTION_NOT_FOUND');
    if (!(await this.actions.press(request, target, args, installationId)))
      throw httpError('PLUGIN_OFF');
    return this.outcome(ownerId, request.agentId, callId);
  }

  /** What became of the press; 404 ACTION_NOT_FOUND for an unknown one and a reading one that still runs. */
  async view(
    ownerId: string,
    threadId: string,
    callId: string,
  ): Promise<ActionCallView> {
    return this.outcome(
      ownerId,
      await this.rootIdOf(ownerId, threadId),
      callId,
    );
  }

  /**
   * A read of the plugin's screen: only a reading action of a turned on plugin. `threadId` absent — the tab of a new
   * chat.
   */
  async read(
    plugin: ShippedPlugin,
    call: {
      readonly viewerId: string;
      readonly functionName: string;
      readonly args: Record<string, unknown>;
      readonly threadId?: string;
      readonly signal: AbortSignal;
    },
  ): Promise<AppFunctionRunAnswer> {
    const { viewerId: ownerId, threadId, args, signal } = call;
    const rootId =
      threadId === undefined ? null : await this.rootIdOf(ownerId, threadId);
    const target = targetOf(plugin, call.functionName);
    if (target === undefined || target.action.changes)
      throw httpError('APP_FUNCTION_NOT_FOUND');
    const answer = await this.actions.read(target, {
      ownerId,
      rootId,
      args,
      signal,
    });
    if (answer.kind !== 'refuse') return answer;
    if (answer.reason === 'plugin_off') throw httpError('PLUGIN_OFF');
    throw httpErrorWith('ACTION_UNAVAILABLE', {
      reason: answer.reason,
    } satisfies Pick<ActionUnavailableError, 'reason'>);
  }

  private async outcome(
    ownerId: string,
    agentId: string,
    callId: string,
  ): Promise<ActionCallView> {
    const press = await this.actions.pressed({ agentId, ownerId, callId });
    if (press === undefined) throw httpError('ACTION_NOT_FOUND');
    return toCallView(press);
  }

  private async rootIdOf(ownerId: string, threadId: string): Promise<string> {
    return (await ownedRoot(this.conversationOps, threadId, ownerId)).rootId;
  }
}
