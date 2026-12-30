import { Inject, Injectable } from '@nestjs/common';

import type { PluginAction, SettingsValue } from '@overture-os/contracts';
import { ConversationsRepository, SettingsRepository } from '@overture-os/db';
import type { StepContext } from '@overture-os/runtime';

import { LOCAL_ACTIONS, MASK_SECRETS } from '../agents.tokens';
import { ConversationFiles } from '../files/conversation-files';
import { LOST_ON_COMPUTER_TEXT } from '../session/call-records';
import {
  maskValue,
  readToolResultSettings,
} from '../tools/results/large-result';
import { storedValueResult } from '../tools/results/value-result';
import type { ToolRunResult } from '../tools/tool';

import type { AppFunctionRunAnswer } from './app-functions';
import type {
  LocalActionAnswer,
  LocalActionRun,
  LocalActions,
  LocalRefusalReason,
} from './local-actions';
import { localFailureText } from './local-failure-text';

/** What a step that waits for the user's computer keeps of its time to write what came. */
export const STEP_RESERVE_MS = 30_000;

/** An action that runs on the user's computer. */
export type LocalAction = Extract<PluginAction, { executor: 'local' }>;

/** What to run, and whose call it is. */
interface LocalRequest {
  readonly action: LocalAction;
  readonly ownerId: string;
  /** The computer the call goes to; `null` — the call comes from none. */
  readonly installationId: string | null;
  readonly callId: string;
  readonly args: Record<string, unknown>;
  readonly signal: AbortSignal;
  /** The folder of a CLI's conversation; absent — the folder of the project. */
  readonly placeId?: string;
}

/** A call of the conversation `rootId`; `step` — the step that waits for it. */
export interface LocalLaunch extends LocalRequest {
  readonly rootId: string;
  readonly step: Pick<StepContext, 'deadline' | 'yieldSlot'>;
}

/** A call from a plugin's tab; `projectId` `null` — it is open outside projects, `threadId` `null` — in a new chat. */
export interface LocalTabCall extends LocalRequest {
  readonly projectId: string | null;
  readonly threadId: string | null;
}

type StartedAnswer = Exclude<LocalActionAnswer, { outcome: 'refused' }>;

/** Why an action did not start. */
const NOT_STARTED: Record<LocalRefusalReason | 'no_computer', string> = {
  no_computer:
    "it runs on the user's computer, and the request came not from the desktop app",
  desktop_offline: "there is no connection with the user's computer",
  desktop_outdated: "the desktop app on the user's computer is too old",
  folder_not_chosen: 'no project folder is chosen on this computer',
  folder_unavailable: "the project folder does not open on the user's computer",
  program_missing: "a needed program is missing on the user's computer",
};

function notStarted(
  reason: keyof typeof NOT_STARTED,
  program?: string,
): StartedAnswer {
  const why = NOT_STARTED[reason];
  return {
    outcome: 'tool_error',
    text: `The action did not run: ${program === undefined ? why : `${why} (${program})`}.`,
  };
}

const failed = (
  text: string,
): Extract<ToolRunResult, { readonly kind: 'done' }> => ({
  kind: 'done',
  outcome: 'tool_error',
  text,
});

/** The runs of the plugins' actions on the user's computer. */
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

  /** Runs the action as a call of its conversation. The wait takes no slot of the steps. */
  async launch({
    rootId,
    step,
    ...request
  }: LocalLaunch): Promise<ToolRunResult> {
    const { action, callId } = request;
    const conversation = await this.conversationRows.find(rootId);
    if (conversation === undefined)
      throw new Error(`Conversation ${rootId} of a local action is missing`);
    const timeoutMs = Math.min(
      action.timeoutSeconds * 1000,
      step.deadline - Date.now() - STEP_RESERVE_MS,
    );
    if (timeoutMs <= 0)
      return failed(
        'The step had no time left for this action, so it did not run. Call it again.',
      );
    step.yieldSlot();
    const end = await this.run({
      ...request,
      projectId: conversation.projectId,
      threadId: rootId,
      timeoutMs,
    });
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

  /** Runs the action for the plugin's tab. */
  async runInTab(request: LocalTabCall): Promise<AppFunctionRunAnswer> {
    const { action, signal } = request;
    const { timeoutSeconds } = action;
    const end = await this.run({
      ...request,
      timeoutMs: timeoutSeconds * 1000,
    });
    if (signal.aborted) return { kind: 'aborted' };
    switch (end.outcome) {
      case 'connection_lost':
        return {
          kind: 'failed',
          reason: 'exception',
          text: LOST_ON_COMPUTER_TEXT,
          timeoutSeconds,
        };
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

  /**
   * Sends the action to the computer. One that did not start is a failed one. An action whose answer was lost may have
   * changed something, so only the loss of a reading one is the same as no connection.
   */
  private async run({
    action,
    ownerId,
    installationId,
    projectId,
    placeId,
    ...request
  }: LocalRequest &
    Pick<LocalActionRun, 'threadId' | 'timeoutMs'> &
    Pick<LocalTabCall, 'projectId'>): Promise<StartedAnswer> {
    if (installationId === null) return notStarted('no_computer');
    const folder =
      placeId === undefined
        ? projectId !== null && { projectId }
        : { projectId, placeId };
    if (folder === false) return notStarted('folder_not_chosen');
    const answer = await this.local.run({
      ...request,
      ...folder,
      address: { ownerId, installationId },
      action: action.name,
    });
    if (answer.outcome === 'refused')
      return notStarted(answer.reason, answer.detail);
    if (answer.outcome === 'connection_lost' && !action.changes)
      return notStarted('desktop_offline');
    return answer;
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
