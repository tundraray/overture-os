import { randomUUID } from 'node:crypto';

import {
  type PluginAction,
  type PluginKey,
  pluginServer,
} from '@overture-os/contracts';
import { Inject, Injectable } from '@nestjs/common';

import {
  type AccessAudit,
  type PluginActionCallEntry,
  pluginActionCallEntry,
} from '../access-gate';
import { ACCESS_AUDIT, MASK_SECRETS } from '../agents.tokens';
import { type ActionRefusal, checkAction } from '../apps/action-check';
import type { AppFunctionRunAnswer } from '../apps/app-functions';
import { PluginActionTools, type TabCall } from '../apps/plugin-action-tools';
import { maskValue } from '../tools/results/large-result';
import { valueResult } from '../tools/results/value-result';
import type { ActionTool } from '../tools/tool-registry';

/** An action of a shipped plugin as one user has it. */
export interface ActionTarget {
  readonly appId: string;
  readonly plugin: { readonly key: PluginKey; readonly name: string };
  /** The user turned the plugin on. */
  readonly enabled: boolean;
  readonly action: PluginAction;
}

/** A call the user makes from the plugin's tab. */
export interface TabRequest extends Pick<TabCall, 'place' | 'installationId'> {
  readonly ownerId: string;
  readonly args: Record<string, unknown>;
}

/** The action's one tool, which holds its schema. */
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

/** How a call from the tab ended, as the feed would say it of a call. */
function endingOf(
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

/**
 * The actions the user himself calls from a plugin's tab: the press of a button and the reads of its screen. Both run
 * at once and write nothing into a conversation. The caller has found the conversation among those the owner sees, so
 * its project is open to him.
 */
@Injectable()
export class ActionOperations {
  constructor(
    @Inject(PluginActionTools)
    private readonly actionTools: Pick<
      PluginActionTools,
      'toolsOf' | 'runInTab'
    >,
    @Inject(ACCESS_AUDIT) private readonly audit: AccessAudit,
    @Inject(MASK_SECRETS) private readonly mask: (text: string) => string,
  ) {}

  /** Runs the action of a pressed button to its end, whether or not its client still waits. */
  press(
    target: ActionTarget,
    request: TabRequest & {
      readonly place: Extract<TabCall['place'], { kind: 'conversation' }>;
    },
  ): Promise<ActionRefusal | AppFunctionRunAnswer> {
    const { rootId } = request.place;
    return this.run(target, request, new AbortController().signal, {
      threadId: rootId,
      agentId: rootId,
      source: 'button',
    });
  }

  /** Runs a reading action for the plugin's screen. */
  read(
    target: ActionTarget,
    request: TabRequest,
    signal: AbortSignal,
  ): Promise<ActionRefusal | AppFunctionRunAnswer> {
    return this.run(target, request, signal, { appId: target.appId });
  }

  private async run(
    target: ActionTarget,
    { ownerId, args, place, installationId }: TabRequest,
    signal: AbortSignal,
    auditPlace: PluginActionCallEntry['after']['place'],
  ): Promise<ActionRefusal | AppFunctionRunAnswer> {
    const { appId, plugin, action, enabled } = target;
    const callId = randomUUID();
    const verdict = checkAction({
      tool: enabled ? toolOf(this.actionTools, target) : null,
      projectOpen: true,
      args,
      source: { kind: 'button' },
    });
    const answer =
      verdict.kind === 'refuse'
        ? verdict
        : await this.actionTools.runInTab(
            { appId, action, ownerId, args, signal },
            { callId, place, installationId },
          );
    await this.audit(
      pluginActionCallEntry({
        reason: undefined,
        ...endingOf(answer),
        ownerId,
        pair: { server: pluginServer(plugin.key), tool: action.name },
        callId,
        place: auditPlace,
        args: maskValue(args, this.mask),
      }),
    );
    return answer;
  }
}
