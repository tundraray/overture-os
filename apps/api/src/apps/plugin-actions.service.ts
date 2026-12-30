import { Inject, Injectable } from '@nestjs/common';
import {
  ActionOperations,
  type ActionPlace,
  type ActionTarget,
  type AppFunctionRunAnswer,
  ConversationOperations,
  type PressView,
} from '@overture-os/agents';
import type {
  ActionCallBody,
  ActionCallView,
  ActionUnavailableError,
  PluginActions,
  PluginActionsQuery,
} from '@overture-os/contracts';
import { ownedRoot } from '../chat/threads/owned-root';
import { httpError, httpErrorWith } from '../common/api-error';
import { LibraryService } from '../library/library.service';
import type { ShippedPlugin } from '../library/library.types';
import { ProjectsService } from '../projects/projects.service';

/** The plugin's action by its name as the operations of `agents` take it; `undefined` — it declares none. */
function targetOf(
  { appId, key, name, enabled, actions }: ShippedPlugin,
  actionName: string,
): ActionTarget | undefined {
  const action = actions.find((candidate) => candidate.name === actionName);
  return action && { appId, plugin: { key, name }, enabled, action };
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
 * is 404 THREAD_NOT_FOUND, a project closed to him 404 PROJECT_NOT_FOUND.
 */
@Injectable()
export class PluginActionsService {
  constructor(
    private readonly library: LibraryService,
    @Inject(ConversationOperations)
    private readonly conversationOps: ConversationOperations,
    @Inject(ActionOperations) private readonly actions: ActionOperations,
    private readonly projects: ProjectsService,
  ) {}

  async list(
    ownerId: string,
    query: PluginActionsQuery,
    installationId: string | null,
  ): Promise<PluginActions[]> {
    const place = await this.placeOf(ownerId, query);
    const plugins = await this.library.shippedPlugins(ownerId);
    const availabilityOf = await this.actions.availabilityFor(
      { ownerId, place, installationId },
      plugins.flatMap(({ enabled, actions }) => (enabled ? actions : [])),
    );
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
          availability: plugin.enabled
            ? availabilityOf(action)
            : { available: false, reason: 'plugin_off' },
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
   * chat, of the project `projectId` or outside projects.
   */
  async read(
    plugin: ShippedPlugin,
    call: {
      readonly viewerId: string;
      readonly functionName: string;
      readonly args: Record<string, unknown>;
      readonly threadId?: string;
      readonly projectId?: string;
      readonly installationId: string | null;
      readonly signal: AbortSignal;
    },
  ): Promise<AppFunctionRunAnswer> {
    const { viewerId: ownerId, installationId, args, signal } = call;
    const place = await this.placeOf(ownerId, call);
    const target = targetOf(plugin, call.functionName);
    if (target === undefined || target.action.changes)
      throw httpError('APP_FUNCTION_NOT_FOUND');
    const answer = await this.actions.read(target, {
      ownerId,
      place,
      installationId,
      args,
      signal,
    });
    if (answer.kind !== 'refuse') return answer;
    if (answer.reason === 'plugin_off') throw httpError('PLUGIN_OFF');
    throw httpErrorWith('ACTION_UNAVAILABLE', {
      reason: answer.reason,
      detail: answer.refusalDetail?.program,
    } satisfies Pick<ActionUnavailableError, 'reason' | 'detail'>);
  }

  /** The place of the user's client, once he is known to see it. */
  private async placeOf(
    ownerId: string,
    { threadId, projectId }: PluginActionsQuery,
  ): Promise<ActionPlace> {
    if (threadId !== undefined)
      return {
        kind: 'conversation',
        rootId: await this.rootIdOf(ownerId, threadId),
      };
    if (projectId === undefined) return { kind: 'none' };
    const project = await this.projects.seen(projectId, ownerId);
    return { kind: 'project', projectId: project.id };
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
