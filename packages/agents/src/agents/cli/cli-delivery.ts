import { Inject, Injectable } from '@nestjs/common';

import type { Logger } from '@overture-os/common';
import {
  CliExecutorSchema,
  HistoryEventSchema,
  type CliConversation,
} from '@overture-os/contracts';
import {
  ConversationsRepository,
  isCliTurnRunning,
  MessagesRepository,
  RuntimeInboxRepository,
  RuntimeTasksRepository,
  SettingsRepository,
  type ConversationCli,
  type ConversationRow,
} from '@overture-os/db';
import type {
  StepContext,
  StepMessage,
  StepResult,
} from '@overture-os/runtime';

import {
  agentOwner,
  attachedFiles,
  ConversationNews,
  History,
  signalChange,
  type NewHistoryEntry,
} from '../../session';
import { AGENTS_LOGGER, CLI_COMPUTER, cutText } from '../../shared';
import { readToolResultSettings } from '../../tools';
import { CONTINUED_EVENT, signalAttention, wordsEntry } from '../base';

import type { CliComputer, CliWords, WordsEnd } from './cli-computer';
import { lastAnswer } from './cli-conversation';
import { turnEndOf } from './turn-change';

/** Words the step gives to the CLI. */
interface Words extends Omit<CliWords, 'conversation'> {
  /** Their entry in the history; `null` — the first message, which stands there already. */
  readonly entry: NewHistoryEntry | null;
}

type FailedStep = Extract<StepResult, { outcome: 'fail' }>;

type CliRow = ConversationRow & { readonly cli: ConversationCli };

function queuedWords(message: StepMessage): Words[] {
  const entry = wordsEntry(message);
  if (entry === undefined) return [];

  return [
    {
      messageId: message.messageId,
      text: entry.content.text,
      files: entry.kind === 'user_message' ? attachedFiles(entry.content) : [],
      byAgent: entry.kind === 'agent_message',
      entry,
    },
  ];
}

/**
 * The step of a conversation with a CLI: gives the words of its queue, and its first message, to the computer the CLI
 * works on. Whoever closes the words first wins: the event of the computer that took them, or this step, which writes
 * them with an error when the computer refused them or stayed silent. The turn they start belongs to the computer, so the
 * step waits for no end of it: a message in the queue brings the end of an assignment's turn, and the step ends the
 * assignment with it.
 */
@Injectable()
export class CliDelivery {
  private readonly logger: Logger;

  constructor(
    @Inject(CLI_COMPUTER) private readonly computer: CliComputer,
    @Inject(History)
    private readonly history: Pick<History, 'append' | 'after' | 'task'>,
    @Inject(MessagesRepository)
    private readonly messageRows: Pick<MessagesRepository, 'lastSeq'>,
    @Inject(ConversationsRepository)
    private readonly conversationRows: Pick<
      ConversationsRepository,
      'find' | 'update'
    >,
    @Inject(RuntimeInboxRepository)
    private readonly inboxRows: Pick<RuntimeInboxRepository, 'markDelivered'>,
    @Inject(RuntimeTasksRepository)
    private readonly signals: Pick<RuntimeTasksRepository, 'notify'>,
    @Inject(ConversationNews)
    private readonly news: Pick<ConversationNews, 'failed'>,
    @Inject(SettingsRepository)
    private readonly settingsRows: Pick<SettingsRepository, 'read'>,
    @Inject(AGENTS_LOGGER) logger: Logger,
  ) {
    this.logger = logger.child({ service: 'agents.cli-delivery' });
  }

  async step(ctx: StepContext): Promise<StepResult> {
    let failure: StepResult | undefined;
    let hasDelivered = false;

    for (const words of await this.wordsOf(ctx)) {
      const end = await this.deliver(ctx, words);
      if (end.status === 'ready') {
        hasDelivered = true;
        failure = undefined;
      } else {
        const failed = await this.giveUp(ctx, words, end);
        // What the agent above has to hear of outweighs an end it is not told.
        failure = failed?.quiet ? (failure ?? failed) : (failed ?? failure);
      }
    }

    if (failure !== undefined) return failure;

    // The words just delivered are in a turn of their own, whose end comes with a later message.
    const ended = hasDelivered ? undefined : await this.assignmentEnd(ctx);
    return ended ?? { outcome: 'wait' };
  }

  /** How the step ends an assignment whose turn is over; `undefined` — the conversation goes on. */
  private async assignmentEnd({
    taskId,
    messages,
  }: StepContext): Promise<StepResult | undefined> {
    const end = turnEndOf(messages);
    if (end === undefined) return undefined;

    const { cli } = await this.conversation(taskId);
    if (isCliTurnRunning(cli)) return undefined;
    if (end.outcome === 'failed') return { ...end, outcome: 'fail' };

    const report = await this.reportOf(taskId, cli);
    return { outcome: 'complete', result: { report, document: null } };
  }

  /** The last text of the CLI itself in its last turn with messages, cut as a large result of a tool. */
  private async reportOf(
    taskId: string,
    { lastTurnAfterSeq }: ConversationCli,
  ): Promise<string> {
    const entries = await this.history.after(taskId, lastTurnAfterSeq ?? 0);
    const last = lastAnswer(entries, ({ content }) => content.text !== '');
    const { storeFromChars } = await readToolResultSettings(this.settingsRows);
    return cutText(last?.content.text ?? '', storeFromChars);
  }

  /**
   * The first message, while nobody has closed it, and the words of the queue. They open a conversation that was over
   * again: its continuation goes ahead of them.
   */
  private async wordsOf(ctx: StepContext): Promise<Words[]> {
    const { taskId, parentId, messages } = ctx;
    const { closed, cli } = await this.conversation(taskId);
    const queued = messages.flatMap(queuedWords);
    if (closed) {
      await ctx.guard(async () => {
        await this.history.append(taskId, [CONTINUED_EVENT]);
        await this.conversationRows.update(taskId, { closed: false });
      });
    }
    if (cli.lastTurnAfterSeq !== null) return queued;

    const first = await this.history.task(taskId);
    return [
      {
        messageId: taskId,
        text: first.text,
        files: attachedFiles(first),
        byAgent: parentId !== null,
        entry: null,
      },
      ...queued,
    ];
  }

  private async deliver(
    ctx: StepContext,
    { messageId, text, files, byAgent }: Words,
  ): Promise<WordsEnd> {
    const row = await this.conversation(ctx.taskId);
    const conversation = await this.leadBy(row, ctx.rootId);

    ctx.yieldSlot();

    const end = await this.computer.deliver(
      { ownerId: row.ownerId, installationId: row.cli.installationId },
      { conversation, messageId, text, files, byAgent },
      ctx.signal,
    );

    // Cut off: the next step sends the words again with the same id.
    ctx.signal.throwIfAborted();
    return end;
  }

  /** What the computer needs to lead the conversation. */
  private async leadBy(
    { id, model: executor, cli }: CliRow,
    rootId: string,
  ): Promise<CliConversation> {
    const { placeId, model, effort, lastTurnAfterSeq } = cli;
    return {
      conversationId: id,
      placeId,
      executor: CliExecutorSchema.parse(executor),
      projectId: (await this.conversationRows.find(rootId))!.projectId,
      model,
      effort,
      lastSeq: await this.messageRows.lastSeq(id),
      firstPending: lastTurnAfterSeq === null,
    };
  }

  /**
   * Closes the words with an error unless the computer has taken them meanwhile. Returns how the step ends then:
   * an assignment whose words start no turn has failed, and the agent above learns it at once. One the user's words
   * opened again ends without a word to that agent, which has its report already.
   */
  private async giveUp(
    ctx: StepContext,
    { messageId, entry, byAgent }: Words,
    end: Exclude<WordsEnd, { status: 'ready' }>,
  ): Promise<FailedStep | undefined> {
    const { taskId, rootId, parentId } = ctx;
    const ownerId = agentOwner(ctx);
    const reason = end.status;

    const detail =
      end.status === 'file_not_saved'
        ? `${end.file}: ${end.reason}`
        : undefined;

    const isSilent =
      reason === 'desktop_offline' || reason === 'desktop_outdated';

    const given = await ctx.guard(async () => {
      const { cli } = await this.conversation(taskId);
      if (!(await this.close(taskId, cli, { messageId, entry }))) {
        return undefined;
      }

      const turnRuns = isCliTurnRunning(cli);
      const { message_refused: refused, failed } = HistoryEventSchema.enum;

      const event =
        entry !== null && !isSilent && (turnRuns || !byAgent)
          ? refused
          : failed;

      await this.history.append(taskId, [
        ...(entry === null ? [] : [entry]),
        { kind: 'event', content: { event, reason, model: null, detail } },
      ]);

      await signalChange(this.signals, {
        ownerId,
        threadId: rootId,
        kind: 'entries',
        agentId: taskId,
      });

      if (event === failed && parentId === null) {
        await signalAttention({ signals: this.signals }, ctx, 'failure');
        await this.news.failed({ rootId, ownerId });
      }

      return {
        event,
        endsAssignment:
          !turnRuns &&
          (byAgent ||
            (parentId !== null && (await this.isOnlyReopened(taskId, cli)))),
      };
    });

    if (given.outcome === 'fenced' || given.value === undefined) {
      return undefined;
    }

    this.logger.info('cli words closed with an error', {
      agentId: taskId,
      rootId,
      ownerId,
      messageId,
      reason,
      ...given.value,
    });

    return given.value.endsAssignment
      ? {
          outcome: 'fail',
          reason,
          message:
            detail ?? `The assignment was not delivered to the CLI: ${reason}`,
          ...(!byAgent && { quiet: true }),
        }
      : undefined;
  }

  /** Words have opened the finished conversation again, and no turn has begun since. */
  private async isOnlyReopened(
    taskId: string,
    { lastTurnAfterSeq }: ConversationCli,
  ): Promise<boolean> {
    const entries = await this.history.after(taskId, lastTurnAfterSeq ?? 0);
    return entries.some(
      ({ kind, content }) =>
        kind === 'event' && content.event === HistoryEventSchema.enum.continued,
    );
  }

  /** Takes the words from whoever comes later; `false` — the computer has taken them. */
  private async close(
    taskId: string,
    cli: ConversationCli,
    { messageId, entry }: Pick<Words, 'messageId' | 'entry'>,
  ): Promise<boolean> {
    if (entry !== null) {
      const closed = await this.inboxRows.markDelivered(taskId, [messageId]);
      return closed.length > 0;
    }
    if (cli.lastTurnAfterSeq !== null) return false;

    await this.conversationRows.update(taskId, {
      cli: { lastTurnAfterSeq: await this.messageRows.lastSeq(taskId) },
    });

    return true;
  }

  private async conversation(taskId: string): Promise<CliRow> {
    const row = await this.conversationRows.find(taskId);
    if (!row?.cli) throw new Error(`Conversation ${taskId} has no CLI`);

    return { ...row, cli: row.cli };
  }
}
