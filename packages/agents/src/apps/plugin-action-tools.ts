import { Inject, Injectable } from '@nestjs/common';

import {
  pluginActionToolName,
  type MessageContext,
  type PluginAction,
} from '@overture-os/contracts';
import {
  ConversationsRepository,
  SettingsRepository,
  type ConversationRow,
} from '@overture-os/db';

import { MASK_SECRETS, RECORD_LIBRARY } from '../agents.tokens';
import { History } from '../session/history';
import type { RecordHeader, RecordLibrary } from '../start/record-library';
import {
  cutText,
  maskValue,
  readToolResultSettings,
} from '../tools/results/large-result';
import { storedValueResult } from '../tools/results/value-result';
import { actionArgsSchema } from '../tools/run-code/typed-fields';
import type {
  OutsideAgentTool,
  OutsideToolInput,
  ToolRunResult,
} from '../tools/tool';
import type { ActionTool } from '../tools/tool-registry';

import {
  PLUGIN_OFF_REFUSAL,
  refusedRun,
  type ActionRefusal,
} from './action-check';
import { AppFunctions, type AppFunctionRunAnswer } from './app-functions';
import { LocalActionRuns } from './local-action-runs';

type ActionArgs = Record<string, unknown>;

/** An action to run: the app that declares it, and whose call it is. */
export interface ActionRun {
  readonly appId: string;
  readonly action: PluginAction;
  readonly ownerId: string;
  readonly args: ActionArgs;
  readonly signal: AbortSignal;
}

/** A run that ends a call of the conversation `rootId`. */
interface ActionLaunch extends ActionRun {
  readonly rootId: string;
  readonly callId: string;
  /** The user's computer a local action goes to; `null` — the call comes from none. */
  readonly installationId: string | null;
  /** The folder of the conversation whose CLI calls; absent — the folder of the project. */
  readonly placeId?: string;
  /** The step that waits for the call. */
  readonly step: Pick<OutsideToolInput<unknown>, 'deadline' | 'yieldSlot'>;
}

/** Where the user has the plugin's tab open: a conversation, a new chat of a project, or neither. */
export type ActionPlace =
  | { readonly kind: 'conversation'; readonly rootId: string }
  | { readonly kind: 'project'; readonly projectId: string }
  | { readonly kind: 'none' };

/** A call from a plugin's tab; `installationId` — the computer the user is on, `null` — the web. */
export interface TabCall {
  readonly callId: string;
  readonly place: ActionPlace;
  readonly installationId: string | null;
}

/** Why a function gave no value, as the model reads it. */
function failureOf(
  answer: Exclude<AppFunctionRunAnswer, { kind: 'value' }>,
): string {
  switch (answer.kind) {
    case 'aborted':
      return 'The action was stopped';
    case 'refused':
      return `${answer.tool} was refused: ${answer.reason}`;
    case 'failed':
      if (answer.reason === 'timeout')
        return `No result in ${answer.timeoutSeconds} seconds`;
      return answer.text ?? `The action failed: ${answer.reason}`;
  }
}

/** The context of a call from the plugin's tab in the conversation. */
const contextOf = ({ id, projectId }: ConversationRow): MessageContext => ({
  projectId,
  threadId: id,
  screen: { kind: 'thread' },
});

/** The tools of the plugins' actions: what an agent calls, and the runs of the actions. */
@Injectable()
export class PluginActionTools {
  constructor(
    @Inject(LocalActionRuns)
    private readonly localRuns: Pick<LocalActionRuns, 'launch' | 'runInTab'>,
    @Inject(RECORD_LIBRARY)
    private readonly library: Pick<RecordLibrary, 'resolve'>,
    @Inject(AppFunctions)
    private readonly functions: Pick<AppFunctions, 'change' | 'read'>,
    /** The user's last message: its context goes to the function. */
    @Inject(History) private readonly history: Pick<History, 'lastMessage'>,
    /** The project of the conversation a tab is open in. */
    @Inject(ConversationsRepository)
    private readonly conversationRows: Pick<ConversationsRepository, 'find'>,
    @Inject(SettingsRepository)
    private readonly settingsRows: Pick<SettingsRepository, 'read'>,
    @Inject(MASK_SECRETS) private readonly mask: (text: string) => string,
  ) {}

  /** The actions the app `appId` of an enabled plugin declares, a tool each. */
  toolsOf(
    appId: string,
    plugin: NonNullable<RecordHeader['pluginActions']>,
  ): ActionTool[] {
    return plugin.actions.map((declared): ActionTool => {
      const name = pluginActionToolName(plugin.key, declared.name);
      const tool: OutsideAgentTool<ActionArgs> = {
        name,
        description: declared.description,
        argsSchema: actionArgsSchema(declared.inputs),
        mode: 'outside',
        deferred: true,
        readOnly: !declared.changes,
        // The paths, the texts of files and the commands of the user's computer stay out of the log.
        ...(declared.executor === 'local'
          ? { loggedArgs: (args) => ({ keys: Object.keys(args) }) }
          : {}),
        execute: ({
          args,
          caller,
          callId,
          signal,
          installationId,
          placeId,
          deadline,
          yieldSlot,
        }) =>
          this.launch({
            appId,
            action: declared,
            ownerId: caller.ownerId,
            rootId: caller.rootId,
            callId,
            args,
            signal,
            installationId: installationId ?? null,
            placeId,
            step: { deadline, yieldSlot },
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
   * Runs the action as a call of its conversation: on the user's computer or as the app's function, which gets what the
   * user's last message says he has open.
   */
  private async launch({
    rootId,
    callId,
    installationId,
    placeId,
    step,
    ...run
  }: ActionLaunch): Promise<ToolRunResult> {
    const { action } = run;
    if (action.executor === 'local') {
      if ((await this.library.resolve(run.ownerId, run.appId)) === null)
        return refusedRun(PLUGIN_OFF_REFUSAL);
      return this.localRuns.launch({
        ...run,
        action,
        rootId,
        callId,
        installationId,
        placeId,
        step,
      });
    }
    const last = await this.history.lastMessage(rootId);
    const answer = await this.runFunction(run, last?.content.context ?? null);
    return answer.kind === 'refuse'
      ? refusedRun(answer)
      : this.resultOf(callId, answer);
  }

  /** Runs the action for the plugin's tab, its app read again as for a call. */
  async runInTab(
    run: ActionRun,
    { place, callId, installationId }: TabCall,
  ): Promise<ActionRefusal | AppFunctionRunAnswer> {
    const conversation =
      place.kind === 'conversation'
        ? await this.conversationOf(place.rootId)
        : null;
    const context = conversation && contextOf(conversation);
    const { action } = run;
    if (action.executor === 'server') return this.runFunction(run, context);
    if ((await this.library.resolve(run.ownerId, run.appId)) === null)
      return PLUGIN_OFF_REFUSAL;
    return this.localRuns.runInTab({
      ...run,
      action,
      callId,
      installationId,
      projectId:
        place.kind === 'project'
          ? place.projectId
          : (conversation?.projectId ?? null),
      placeId: conversation?.cli?.placeId,
      threadId: conversation?.id ?? null,
    });
  }

  /**
   * Runs the action's function with the arguments and the context: its app is read again for the user right before, so
   * a plugin he turned off meanwhile runs nothing. The function of a reading action writes nothing.
   */
  private async runFunction(
    { appId, action, ownerId, args, signal }: ActionRun,
    context: MessageContext | null,
  ): Promise<ActionRefusal | AppFunctionRunAnswer> {
    const app = await this.library.resolve(ownerId, appId);
    if (app === null) return PLUGIN_OFF_REFUSAL;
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
    return action.changes
      ? this.functions.change(run)
      : this.functions.read(run);
  }

  private async conversationOf(rootId: string): Promise<ConversationRow> {
    const conversation = await this.conversationRows.find(rootId);
    if (conversation === undefined)
      throw new Error(`Conversation ${rootId} of a plugin's tab is missing`);
    return conversation;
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
        text: cutText(this.mask(failureOf(answer)), settings.storeFromChars),
      };
    return storedValueResult(
      callId,
      maskValue(answer.value, this.mask),
      settings,
    );
  }
}
