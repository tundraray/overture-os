import { Inject, Injectable } from '@nestjs/common';

import {
  ActionOperations,
  ConversationOperations,
  type ActionPlace,
  type ActionTarget,
} from '@overture-os/agents';
import type {
  ActionCallBody,
  AppFunctionResult,
  PluginActions,
  PluginPlace,
} from '@overture-os/contracts';

import { ownedRoot } from '../chat/threads/owned-root';
import { httpError } from '../common/api-error';
import { LibraryService } from '../library/library.service';
import type { ShippedPlugin } from '../library/library.types';
import { ProjectsService } from '../projects/projects.service';

import { appFunctionResult } from './app-function-result';

/** The plugin's action by its name as the operations of `agents` take it; `undefined` — it declares none. */
function targetOf(
  { appId, key, name, enabled, actions }: ShippedPlugin,
  actionName: string,
): ActionTarget | undefined {
  const action = actions.find((candidate) => candidate.name === actionName);
  return action && { appId, plugin: { key, name }, enabled, action };
}

/** The HTTP answer of an action the user called: 409 PLUGIN_OFF, 400 VALIDATION_FAILED for wrong arguments. */
function actionResult(
  answer: Awaited<ReturnType<ActionOperations['read']>>,
): AppFunctionResult | null {
  if (answer.kind === 'refuse') {
    throw httpError(
      answer.reason === 'plugin_off' ? 'PLUGIN_OFF' : 'VALIDATION_FAILED',
    );
  }

  return appFunctionResult(answer);
}

/**
 * The actions of the shipped plugins as the user calls them himself: the list of them, the press of a button in his
 * conversation and the reads of a plugin's screen. A missing, deleted or foreign conversation is 404 THREAD_NOT_FOUND,
 * a project closed to him 404 PROJECT_NOT_FOUND.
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

  async list(ownerId: string): Promise<PluginActions[]> {
    const plugins = await this.library.shippedPlugins(ownerId);
    return plugins.map((plugin) => ({
      ...plugin,
      actions: plugin.actions.map(
        ({ name, title, description, inputs, changes }) => ({
          name,
          title,
          description,
          inputs,
          changes,
        }),
      ),
    }));
  }

  /** Runs the action on the computer the button was pressed on and answers its value. */
  async press(
    ownerId: string,
    threadId: string,
    { plugin: key, action, args }: ActionCallBody,
    installationId: string | null,
  ): Promise<AppFunctionResult | null> {
    const rootId = await this.rootIdOf(ownerId, threadId);

    const plugin = (await this.library.shippedPlugins(ownerId)).find(
      (candidate) => candidate.key === key,
    );

    const target = plugin && targetOf(plugin, action);
    if (target === undefined) throw httpError('ACTION_NOT_FOUND');

    return actionResult(
      await this.actions.press(target, {
        ownerId,
        args,
        place: { kind: 'conversation', rootId },
        installationId,
      }),
    );
  }

  /**
   * A read of the plugin's screen: only a reading action of a turned on plugin. `threadId` absent — the tab of a new
   * chat, of the project `projectId` or outside projects.
   */
  async read(
    plugin: ShippedPlugin,
    call: PluginPlace & {
      readonly viewerId: string;
      readonly functionName: string;
      readonly args: Record<string, unknown>;
      readonly installationId: string | null;
      readonly signal: AbortSignal;
    },
  ): Promise<AppFunctionResult | null> {
    const { viewerId: ownerId, installationId, args, signal } = call;
    const place = await this.placeOf(ownerId, call);
    const target = targetOf(plugin, call.functionName);
    if (target === undefined || target.action.changes) {
      throw httpError('APP_FUNCTION_NOT_FOUND');
    }

    return actionResult(
      await this.actions.read(
        target,
        { ownerId, place, installationId, args },
        signal,
      ),
    );
  }

  /** The place of the user's client, once he is known to see it. */
  private async placeOf(
    ownerId: string,
    { threadId, projectId }: PluginPlace,
  ): Promise<ActionPlace> {
    if (threadId !== undefined) {
      return {
        kind: 'conversation',
        rootId: await this.rootIdOf(ownerId, threadId),
      };
    }
    if (projectId === undefined) return { kind: 'none' };

    const project = await this.projects.seen(projectId, ownerId);
    return { kind: 'project', projectId: project.id };
  }

  private async rootIdOf(ownerId: string, threadId: string): Promise<string> {
    return (await ownedRoot(this.conversationOps, threadId, ownerId)).rootId;
  }
}
