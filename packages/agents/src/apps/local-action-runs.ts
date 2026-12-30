import type { PluginAction, SettingsValue } from '@overture-os/contracts';
import { ConversationsRepository, SettingsRepository } from '@overture-os/db';
import type { StepContext } from '@overture-os/runtime';
import { Inject, Injectable } from '@nestjs/common';

import { LOCAL_ACTIONS, MASK_SECRETS } from '../agents.tokens';
import { ConversationFiles } from '../files/conversation-files';
import { LOST_ON_COMPUTER_TEXT } from '../session/call-records';
import {
  maskValue,
  readToolResultSettings,
} from '../tools/results/large-result';
import { storedValueResult } from '../tools/results/value-result';
import type { ToolRunResult } from '../tools/tool';
import {
  type ActionRefusal,
  type ComputerFacts,
  refusedRun,
  unavailable,
} from './action-check';
import type { AppFunctionRunAnswer } from './app-functions';
import type {
  LocalActionAnswer,
  LocalActionRun,
  LocalActions,
  LocalFolder,
} from './local-actions';
import { localFailureText } from './local-failure-text';

/** What a step that waits for the user's computer keeps of its time to write what came. */
export const STEP_RESERVE_MS = 30_000;

/** An action that runs on the user's computer. */
export type LocalAction = Extract<PluginAction, { executor: 'local' }>;

/** The place a local action works in: the computer and the call it is for. */
interface LocalPlace {
  readonly installationId: string;
  readonly callId: string;
}

/** What to run: the action with its arguments, and whose call it is. */
interface LocalRequest {
  readonly action: LocalAction;
  readonly ownerId: string;
  readonly args: Record<string, unknown>;
  readonly signal: AbortSignal;
}

/** A call of the conversation `rootId`; `step` — the step that waits for it, absent for a press that runs in no step. */
export interface LocalLaunch extends LocalRequest, LocalPlace {
  readonly rootId: string;
  readonly step?: Pick<StepContext, 'deadline' | 'yieldSlot'>;
  /** The folder of the conversation whose CLI calls; absent — the folder of the project. */
  readonly placeId?: string;
}

/** A read of a plugin's screen; `threadId` `null` — the screen of a new chat of the project. */
export interface LocalRead extends LocalRequest, LocalPlace {
  readonly projectId: string;
  readonly threadId: string | null;
}

/**
 * The end of a run as its call needs it: a refusal by its reason. An action whose answer was lost may have changed
 * something, so only the loss of a reading one is the same as no connection.
 */
function endOf(
  { changes }: LocalAction,
  answer: LocalActionAnswer,
): ActionRefusal | Exclude<LocalActionAnswer, { outcome: 'refused' }> {
  if (answer.outcome === 'refused')
    return unavailable(answer.reason, answer.detail);
  if (answer.outcome === 'connection_lost' && !changes)
    return unavailable('desktop_offline');
  return answer;
}

/** The folder of the conversation whose CLI calls, else of the project; `null` — there is neither. */
function folderOf(
  projectId: string | null,
  placeId: string | undefined,
): LocalFolder | null {
  if (placeId !== undefined) return { projectId, placeId };
  return projectId === null ? null : { projectId };
}

const failed = (
  text: string,
): Extract<ToolRunResult, { readonly kind: 'done' }> => ({
  kind: 'done',
  outcome: 'tool_error',
  text,
});

/** The plugins' actions on the user's computer: which of them run now, and the runs themselves. */
@Injectable()
export class LocalActionRuns {
  constructor(
    @Inject(LOCAL_ACTIONS) private readonly local: LocalActions,
    @Inject(ConversationsRepository)
    private readonly conversationRows: Pick<ConversationsRepository, 'find'>,
    /** The file an action added is taken only when it is the user's own. */
    @Inject(ConversationFiles)
    private readonly files: Pick<ConversationFiles, 'ownSummaries'>,
    @Inject(SettingsRepository)
    private readonly settingsRows: Pick<SettingsRepository, 'read'>,
    @Inject(MASK_SECRETS) private readonly mask: (text: string) => string,
  ) {}

  /** The project whose folder the actions of the conversation work in; `null` — it has none. */
  async projectOf(rootId: string): Promise<string | null> {
    const conversation = await this.conversationRows.find(rootId);
    if (conversation === undefined)
      throw new Error(`Conversation ${rootId} of a local action is missing`);
    return conversation.projectId;
  }

  /** Asks the computer which of the actions run on it now; without an address there is nobody to ask. */
  async computer({
    ownerId,
    address,
    projectId,
    placeId,
    actions,
  }: Pick<ComputerFacts, 'address' | 'projectId'> & {
    readonly ownerId: string;
    /** The folder of the conversation whose CLI asks; absent — the folder of the project. */
    readonly placeId?: string;
    /** The names of the actions. */
    readonly actions: readonly string[];
  }): Promise<ComputerFacts> {
    const answers =
      address.kind === 'none'
        ? new Map()
        : await this.local.available({
            address: { ownerId, installationId: address.installationId },
            projectId: projectId ?? null,
            ...(placeId === undefined ? {} : { placeId }),
            actions,
          });
    return { address, projectId, answers };
  }

  /** Runs the action as a call of its conversation. The wait takes no slot of the steps. */
  async launch({
    rootId,
    step,
    placeId,
    ...request
  }: LocalLaunch): Promise<ToolRunResult> {
    const { action, callId } = request;
    const projectId = await this.projectOf(rootId);
    const folder = folderOf(projectId, placeId);
    if (folder === null) return refusedRun(unavailable('folder_not_chosen'));
    const ownMs = action.timeoutSeconds * 1000;
    const timeoutMs =
      step === undefined
        ? ownMs
        : Math.min(ownMs, step.deadline - Date.now() - STEP_RESERVE_MS);
    if (timeoutMs <= 0)
      return failed(
        'The step had no time left for this action, so it did not run. Call it again.',
      );
    step?.yieldSlot();
    const end = await this.run({
      ...request,
      ...folder,
      threadId: rootId,
      timeoutMs,
    });
    if ('kind' in end) return refusedRun(end);
    const settings = await readToolResultSettings(this.settingsRows);
    switch (end.outcome) {
      case 'connection_lost':
        return {
          kind: 'done',
          outcome: 'unknown',
          text: LOST_ON_COMPUTER_TEXT,
        };
      case 'tool_error':
        return {
          ...failed(
            localFailureText(end.text, this.mask, settings.storeFromChars),
          ),
          ...(end.timedOut === true ? { interruption: 'timed_out' } : {}),
        };
      case 'success':
        return end.fileId === undefined
          ? storedValueResult(callId, maskValue(end.value, this.mask), settings)
          : this.addedFile(request, end.fileId, settings);
    }
  }

  /** Runs a reading action for the plugin's screen. */
  async read(
    request: LocalRead,
  ): Promise<ActionRefusal | AppFunctionRunAnswer> {
    const { action, signal } = request;
    const { timeoutSeconds } = action;
    const end = await this.run({
      ...request,
      timeoutMs: timeoutSeconds * 1000,
    });
    if (signal.aborted) return { kind: 'aborted' };
    if ('kind' in end) return end;
    switch (end.outcome) {
      case 'connection_lost':
        throw new Error(`Action ${action.name} of a screen changes something`);
      case 'tool_error':
        return {
          kind: 'failed',
          reason: end.timedOut === true ? 'timeout' : 'exception',
          text: this.mask(end.text),
          timeoutSeconds,
        };
      case 'success':
        return { kind: 'value', value: end.value };
    }
  }

  private async run({
    action,
    ownerId,
    installationId,
    callId,
    args,
    threadId,
    timeoutMs,
    signal,
    ...folder
  }: LocalRequest &
    LocalPlace &
    LocalFolder &
    Pick<LocalActionRun, 'threadId' | 'timeoutMs'>) {
    const answer = await this.local.run({
      address: { ownerId, installationId },
      callId,
      action: action.name,
      args,
      ...folder,
      threadId,
      timeoutMs,
      signal,
    });
    return endOf(action, answer);
  }

  /** The file the desktop app uploaded, as the conversation keeps it. */
  private async addedFile(
    { ownerId, callId }: Pick<LocalLaunch, 'ownerId' | 'callId'>,
    fileId: string,
    settings: SettingsValue<'tool_result_settings'>,
  ): Promise<ToolRunResult> {
    const file = (await this.files.ownSummaries(ownerId, [fileId]))?.[0];
    return file === undefined
      ? failed('The file did not reach the conversation: it is not found.')
      : { ...storedValueResult(callId, file, settings), file };
  }
}
