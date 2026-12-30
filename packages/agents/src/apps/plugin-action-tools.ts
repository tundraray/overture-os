import {
  AGENTS_TOOL_CONFIRMATION,
  type MessageContext,
  type PluginAction,
  pluginActionToolName,
  type PluginKey,
  pluginServer,
} from '@overture-os/contracts';
import { ConversationsRepository, SettingsRepository } from '@overture-os/db';
import { Inject, Injectable } from '@nestjs/common';

import type { AccessAudit } from '../access-gate';
import { ACCESS_AUDIT, MASK_SECRETS, RECORD_LIBRARY } from '../agents.tokens';
import { History } from '../session/history';
import type { RecordHeader, RecordLibrary } from '../start/record-library';
import { toolRefusedEntry } from '../tools/call-check';
import {
  cutText,
  maskValue,
  readToolResultSettings,
  resultForModel,
} from '../tools/results/large-result';
import { valueResult } from '../tools/results/value-result';
import { fieldsSchema } from '../tools/run-code/typed-fields';
import type { OutsideAgentTool, ToolRunResult } from '../tools/tool';
import type { ActionTool } from '../tools/tool-registry';
import { type ActionRefusal, PLUGIN_OFF_REFUSAL } from './action-check';
import { type AppFunctionRunAnswer, AppFunctions } from './app-functions';

type ActionArgs = Record<string, unknown>;

/** A server action to run: the app that holds its function, and whose call it is. */
export interface ActionRun {
  readonly appId: string;
  readonly pluginKey: PluginKey;
  readonly action: PluginAction;
  readonly ownerId: string;
  readonly args: ActionArgs;
  readonly signal: AbortSignal;
}

/** A run that ends a call of the conversation `rootId`. */
export interface ActionLaunch extends ActionRun {
  readonly rootId: string;
  readonly callId: string;
  /** The user called the action with a button, not an agent. */
  readonly pressed: boolean;
}

/** Why a function gave no value, as the model reads it. */
function failureOf(
  answer: Exclude<AppFunctionRunAnswer, { kind: 'value' }>,
): string {
  switch (answer.kind) {
    case 'aborted':
      return 'stopped';
    case 'refused':
      return `${answer.tool} was refused: ${answer.reason}`;
    case 'failed':
      if (answer.reason === 'timeout')
        return `no result in ${answer.timeoutSeconds} seconds`;
      return answer.text === null
        ? answer.reason
        : `${answer.reason}: ${answer.text}`;
  }
}

/** The tools of the plugins' actions: what an agent calls, and the run of a server action. */
@Injectable()
export class PluginActionTools {
  constructor(
    @Inject(RECORD_LIBRARY)
    private readonly library: Pick<RecordLibrary, 'resolve'>,
    @Inject(AppFunctions)
    private readonly functions: Pick<AppFunctions, 'run' | 'read'>,
    /** The user's last message: its context goes to the function. */
    @Inject(History) private readonly history: Pick<History, 'lastMessage'>,
    /** The project of the conversation a button was pressed in. */
    @Inject(ConversationsRepository)
    private readonly conversationRows: Pick<ConversationsRepository, 'find'>,
    @Inject(SettingsRepository)
    private readonly settingsRows: Pick<SettingsRepository, 'read'>,
    /** Gets the refusal of a call whose plugin was turned off before the launch. */
    @Inject(ACCESS_AUDIT) private readonly audit: AccessAudit,
    @Inject(MASK_SECRETS) private readonly mask: (text: string) => string,
  ) {}

  /** The actions the app `appId` of an enabled plugin declares, a tool each; which of them run now is `checkAction`'s. */
  toolsOf(
    appId: string,
    plugin: NonNullable<RecordHeader['pluginActions']>,
  ): ActionTool[] {
    return plugin.actions.map((declared): ActionTool => {
      const name = pluginActionToolName(plugin.key, declared.name);
      const tool: OutsideAgentTool<ActionArgs> = {
        name,
        description: declared.description,
        argsSchema: fieldsSchema(declared.inputs),
        mode: 'outside',
        deferred: true,
        readOnly: !declared.changes,
        ...(declared.changes
          ? {
              confirmation: {
                kind: AGENTS_TOOL_CONFIRMATION,
                editableArgs: false,
                content: () => ({ toolDescription: declared.description }),
              },
            }
          : {}),
        execute: ({ args, caller, callId, signal, pressed }) =>
          this.launch({
            appId,
            pluginKey: plugin.key,
            action: declared,
            ownerId: caller.ownerId,
            rootId: caller.rootId,
            callId,
            args,
            signal,
            pressed: pressed === true,
          }),
      };
      return {
        kind: 'external',
        name,
        description: tool.description,
        inputSchema: tool.argsSchema,
        tool,
        action: {
          declared,
          called: {
            plugin: { key: plugin.key, name: plugin.pluginName },
            title: declared.title,
          },
        },
      };
    });
  }

  /**
   * Runs the action as a call of its conversation. The function gets what the user has open: the conversation itself
   * for a press of a button, else what his last message says.
   */
  async launch({
    rootId,
    callId,
    pressed,
    ...run
  }: ActionLaunch): Promise<ToolRunResult> {
    const context = pressed
      ? await this.conversationContext(rootId)
      : ((await this.history.lastMessage(rootId))?.content.context ?? null);
    const answer = await this.run(run, context);
    return answer.kind === 'refuse'
      ? { kind: 'refused', reason: answer.reason, text: answer.text }
      : this.resultOf(callId, answer);
  }

  /**
   * Runs the action's function with the arguments and the context: its app is read again for the user right before, so
   * a plugin he turned off meanwhile runs nothing. The function of a reading action writes nothing.
   */
  async run(
    { appId, pluginKey, action, ownerId, args, signal }: ActionRun,
    context: MessageContext | null,
  ): Promise<ActionRefusal | AppFunctionRunAnswer> {
    const app = await this.library.resolve(ownerId, appId);
    if (app === null) {
      await this.audit(
        toolRefusedEntry(
          ownerId,
          pluginServer(pluginKey),
          action.name,
          PLUGIN_OFF_REFUSAL.reason,
        ),
      );
      return PLUGIN_OFF_REFUSAL;
    }
    const fn =
      app.kind === 'app'
        ? app.content.functions.find(({ name }) => name === action.name)
        : undefined;
    if (fn === undefined)
      throw new Error(`App ${appId} has no function of action ${action.name}`);
    const run = {
      scope: { appId, viewerId: ownerId },
      fn,
      input: { ...args, context },
      signal,
    };
    return action.changes ? this.functions.run(run) : this.functions.read(run);
  }

  /** The context of a call from the plugin's tab in the conversation. */
  async conversationContext(rootId: string): Promise<MessageContext> {
    const conversation = await this.conversationRows.find(rootId);
    if (conversation === undefined)
      throw new Error(`Conversation ${rootId} of a plugin's tab is missing`);
    return {
      projectId: conversation.projectId,
      threadId: rootId,
      screen: { kind: 'thread' },
    };
  }

  /** The answer for the model, its secrets masked and a long one wrapped; the whole value is stored with the call. */
  private async resultOf(
    callId: string,
    answer: AppFunctionRunAnswer,
  ): Promise<ToolRunResult> {
    const settings = await readToolResultSettings(this.settingsRows);
    if (answer.kind !== 'value')
      return {
        kind: 'done',
        outcome: 'tool_error',
        text: cutText(
          this.mask(`The action failed: ${failureOf(answer)}`),
          settings.storeFromChars,
        ),
      };
    const value = maskValue(answer.value, this.mask);
    const { outcome, text } = valueResult(value);
    const stored = { value, text };
    return {
      kind: 'done',
      outcome,
      text: resultForModel(callId, stored, settings).text,
      stored,
    };
  }
}
