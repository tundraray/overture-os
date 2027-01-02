import { Inject, Injectable } from '@nestjs/common';

import type {
  CliEntry,
  OpenCliCalls,
  SettingsValue,
} from '@overture-os/contracts';
import { SettingsRepository } from '@overture-os/db';

import { ConversationFiles } from '../../files';
import { FILE_NOT_FOUND_TEXT, localFailureText } from '../../plugin-actions';
import {
  History,
  openCalls,
  type HistoryContent,
  type HistoryEntry,
  type NewHistoryEntry,
} from '../../session';
import { MASK_SECRETS } from '../../shared';
import {
  CallRecords,
  isActionCall,
  LOST_ON_COMPUTER_TEXT,
  readToolResultSettings,
  storedValueResult,
} from '../../tools';

import type { LedConversation } from './cli-conversation';

type ResultSettings = SettingsValue<'tool_result_settings'>;
type ResultContent = Extract<CliEntry, { kind: 'tool_result' }>['content'];

/** The calls the entries leave open; `requests` — the calls the open requests of the CLI are about, by request. */
export function openCliCalls(
  entries: readonly HistoryEntry[],
  requests: Readonly<Record<string, string>>,
): OpenCliCalls {
  const times = new Map(
    entries.map(({ seq, createdAt }) => [seq, createdAt.toISOString()]),
  );

  const decided = new Set(
    entries.flatMap((entry) =>
      entry.kind === 'tool_decision' ? [entry.content.callId] : [],
    ),
  );

  return new Map(
    openCalls(entries).map((call) => [
      call.callId,
      {
        call,
        startedAt: times.get(call.answerSeq)!,
        requestIds: Object.keys(requests).filter(
          (requestId) => requests[requestId] === call.callId,
        ),
        decided: decided.has(call.callId),
      },
    ]),
  );
}

/** The entries of a CLI in the history of its conversation. Every method works in the caller's transaction. */
@Injectable()
export class CliRecords {
  constructor(
    @Inject(History) private readonly history: Pick<History, 'append'>,
    @Inject(CallRecords)
    private readonly callRecords: Pick<
      CallRecords,
      'auditAction' | 'storeResult'
    >,
    /** A file an event names is taken only when it is the user's own. */
    @Inject(ConversationFiles)
    private readonly files: Pick<ConversationFiles, 'ownSummaries'>,
    @Inject(SettingsRepository)
    private readonly settingsRows: Pick<SettingsRepository, 'read'>,
    @Inject(MASK_SECRETS) private readonly mask: (text: string) => string,
  ) {}

  /**
   * Appends the entries, one for each given, with the time of its event. `words` — the entries of the server's messages
   * by their ids.
   */
  async append(
    conversation: LedConversation,
    entries: readonly CliEntry[],
    words: ReadonlyMap<string, NewHistoryEntry> = new Map(),
  ): Promise<HistoryEntry[]> {
    const settings = await readToolResultSettings(this.settingsRows);
    const written: NewHistoryEntry[] = [];

    for (const entry of entries) {
      written.push({
        ...(await this.storedOf(conversation, entry, words, settings)),
        createdAt: new Date(entry.createdAt),
      });
    }

    return this.history.append(conversation.task.taskId, written);
  }

  private async storedOf(
    conversation: LedConversation,
    entry: CliEntry,
    words: ReadonlyMap<string, NewHistoryEntry>,
    settings: ResultSettings,
  ): Promise<NewHistoryEntry> {
    const { ownerId, installationId } = conversation.address;

    switch (entry.kind) {
      case 'server_message':
        return words.get(entry.content.messageId)!;
      case 'user_message': {
        const files = await Promise.all(
          entry.content.files.map(({ id }) => this.ownFile(ownerId, id)),
        );

        return {
          kind: 'user_message',
          content: {
            ...entry.content,
            files: files.filter((file) => file !== undefined),
            context: null,
            installationId,
          },
        };
      }
      case 'model_answer': {
        const { reasoning: text, toolCalls, ...content } = entry.content;
        const { model } = conversation.session;
        return {
          kind: 'model_answer',
          content: {
            ...content,
            toolCalls: [...toolCalls],
            ...(text !== null && {
              reasoning: [{ text, providerMetadata: null, model }],
            }),
          },
        };
      }
      case 'action_call':
        return {
          kind: 'action_call',
          content: { call: { ...entry.content.call, installationId } },
        };
      case 'tool_result':
        return {
          kind: 'tool_result',
          content: isActionCall(entry.content)
            ? await this.actionResult(conversation, entry.content, settings)
            : entry.content,
        };
      case 'tool_decision':
        return { kind: 'tool_decision', content: entry.content };
      case 'event':
        return { kind: 'event', content: entry.content };
    }
  }

  /** The result of a plugin's action; it leaves its audit record. */
  private async actionResult(
    { task, address: { ownerId } }: LedConversation,
    { fileId, ...result }: ResultContent,
    settings: ResultSettings,
  ): Promise<HistoryContent<'tool_result'>> {
    const agent = { agentId: task.taskId, rootId: task.rootId, ownerId };

    const ended = {
      ...result,
      ...(await this.actionEnding(agent, { fileId, ...result }, settings)),
    };

    const refusalReason = ended.refusalReason ?? undefined;

    await this.callRecords.auditAction(
      agent,
      { ...ended, refusalReason },
      'cli',
    );

    return ended;
  }

  /** What the program got from an action, without its secrets; a long answer is stored whole. */
  private async actionEnding(
    { agentId, ownerId }: { agentId: string; ownerId: string },
    { callId, outcome, text, fileId }: ResultContent,
    settings: ResultSettings,
  ): Promise<Partial<HistoryContent<'tool_result'>>> {
    if (text === null) {
      return outcome === 'unknown' ? { text: LOST_ON_COMPUTER_TEXT } : {};
    }
    if (outcome !== 'success') {
      return {
        text: localFailureText(text, this.mask, settings.storeFromChars),
      };
    }

    const file =
      fileId === undefined ? null : await this.ownFile(ownerId, fileId);

    if (file === undefined) {
      return { outcome: 'tool_error', text: FILE_NOT_FOUND_TEXT };
    }

    const done = storedValueResult(callId, this.mask(text), settings);
    if (done.stored) {
      await this.callRecords.storeResult(agentId, callId, done.stored);
    }

    return { outcome: done.outcome, text: done.text, file };
  }

  private async ownFile(ownerId: string, id: string) {
    return (await this.files.ownSummaries(ownerId, [id]))?.[0];
  }
}
