import { Inject, Injectable, type OnModuleInit } from '@nestjs/common';
import {
  signalConversation,
  ConversationOperations,
  ShownMessages,
} from '@overture-os/agents';
import { LOGGER, type Logger } from '@overture-os/common';
import {
  CLI_AGENT_TASK_TYPE,
  type DelayedMessage,
  type SendRefusal,
  type DelayMessageRequest,
  type SendDelayedResponse,
  toToolChoice,
} from '@overture-os/contracts';
import {
  Db,
  type DelayedMessageRow,
  DelayedMessagesRepository,
  RuntimeTasksRepository,
} from '@overture-os/db';
import {
  BackgroundPasses,
  CLOCK,
  type Clock,
  inSavepoint,
  passDueRows,
} from '@overture-os/runtime';
import { isUuid } from '../../common/is-uuid';
import { IdentityDirectory } from '../../identity/identity-directory';
import { AgentControlService } from '../agent-control.service';
import { CliAccessService } from '../cli/cli-access.service';
import { SCHEDULE_PASS_BATCH, SCHEDULE_PASS_PERIOD_MS } from '../due-pass';
import { refusalOf } from '../send-refusal';
import { ConversationsService } from '../threads/conversations.service';
import { ownedRoot } from '../threads/owned-root';
import {
  claimSends,
  type ClaimSource,
  shownDelayed,
  StoredDelayedMessageSchema,
} from './delayed-message';
import { httpError } from '../../common/api-error';

/** The owner and conversation a «send now» names: a row of another is as absent as a missing one. */
interface ClaimOwner {
  readonly conversationId: string;
  readonly ownerId: string;
  /** The root of its tree: itself, but for a subagent's conversation. */
  readonly rootId: string;
}

/**
 * Delayed messages (composer-context design-server.md, C3 «api — отложенное сообщение», KD-6, KD-7, Flows 2, 3):
 * the row as the user composed it, the pass over due rows and the claim of one row (due-row-pass.md). A claim —
 * of the pass or of «send now» — holds the row, reads it again, sends the message through the chat's send without a
 * key in a savepoint (platform-send.md) and, in the same commit, deletes the row or writes the refusal on it, so a
 * message leaves at most once (Invariants 1, 2). Every change of a row tells the conversation's live streams
 * (`change` of kind `state`, DC-10). The log carries ids, the term, the refusal and the send's error — never a text.
 */
@Injectable()
export class DelayedMessagesService implements OnModuleInit {
  private readonly logger: Logger;

  constructor(
    private readonly db: Db,
    @Inject(DelayedMessagesRepository)
    private readonly rows: DelayedMessagesRepository,
    private readonly conversations: ConversationsService,
    private readonly agents: AgentControlService,
    private readonly cliAccess: CliAccessService,
    @Inject(ConversationOperations)
    private readonly conversationOps: ConversationOperations,
    @Inject(ShownMessages) private readonly shownMessages: ShownMessages,
    private readonly identity: IdentityDirectory,
    @Inject(RuntimeTasksRepository)
    private readonly taskRows: RuntimeTasksRepository,
    @Inject(BackgroundPasses) private readonly passes: BackgroundPasses,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(LOGGER) logger: Logger,
  ) {
    this.logger = logger.child({ service: 'chat.delayed' });
  }

  /** The pass runs in the runtime's loop with the schedules' period (KD-6, DC-7). */
  onModuleInit(): void {
    this.passes.register({
      name: 'delayed-messages',
      periodMs: SCHEDULE_PASS_PERIOD_MS,
      pass: () => this.pass(),
    });
  }

  /**
   * POST /threads/:threadId/delayed (Flow 2): a term not after the runtime's clock is 400 `SEND_AT_PASSED`; the
   * conversation is the owner's (404 `THREAD_NOT_FOUND`), one with a CLI takes no delayed message, and the files and tools are checked as a send checks them. The
   * row keeps the mentions' references and the open document or file without snapshots: the send at the term checks
   * them and takes the snapshots. It keeps the computer it was written on too, whoever sends it later.
   */
  async create(
    threadId: string,
    ownerId: string,
    { sendAt, text, files, tools, mentions = [], screen }: DelayMessageRequest,
    installationId: string | null,
  ): Promise<DelayedMessage> {
    const term = new Date(sendAt);
    if (term.getTime() <= this.clock.now().getTime())
      throw httpError('SEND_AT_PASSED');
    const { executor } = await ownedRoot(
      this.conversationOps,
      threadId,
      ownerId,
    );
    // A CLI works only while the user is at the computer.
    if (executor !== null) throw httpError('VALIDATION_FAILED');
    const parts = await this.conversations.checkedParts(ownerId, {
      files,
      tools,
    });
    const row = await this.db.transaction(async () => {
      const inserted = await this.rows.insert({
        conversationId: threadId,
        ownerId,
        sendAt: term,
        message: {
          text,
          files: parts.files,
          tools: parts.tools,
          mentions,
          screen: screen ?? null,
          installationId,
        },
      });
      await this.signal(threadId, ownerId);
      return inserted;
    });
    this.logger.info('delayed message created', {
      delayedId: row.id,
      threadId,
      ownerId,
      sendAt: row.sendAt.toISOString(),
      fileIds: parts.files.map((file) => file.id),
      tools: parts.tools.map(toToolChoice),
      mentions,
      screen: screen ?? null,
    });
    const [created] = await shownDelayed(this.shownMessages, ownerId, [row]);
    return created!;
  }

  /**
   * POST /threads/:threadId/delayed/:delayedId/send (Flow 3): the same claim from the request, a refused row too. A row
   * that is missing or gone is 404 `DELAYED_NOT_FOUND`, a conversation the owner does not see 404 `THREAD_NOT_FOUND`.
   * A message to a CLI is refused as a new one would be, and its row stays as it was.
   */
  async sendNow(
    threadId: string,
    delayedId: string,
    ownerId: string,
    installationId: string | null,
  ): Promise<SendDelayedResponse> {
    const rootId = await this.ownedRootId(threadId, ownerId);
    await this.cliAccess.check(threadId, installationId);
    const claimed = isUuid(delayedId)
      ? await this.claim(delayedId, 'now', {
          conversationId: threadId,
          ownerId,
          rootId,
        })
      : undefined;
    if (claimed === undefined) throw httpError('DELAYED_NOT_FOUND');
    return { refusal: claimed };
  }

  /**
   * DELETE /threads/:threadId/delayed/:delayedId: the row goes and its message never leaves; else the answers of
   * {@link sendNow}.
   */
  async remove(
    threadId: string,
    delayedId: string,
    ownerId: string,
  ): Promise<void> {
    const rootId = await this.ownedRootId(threadId, ownerId);
    const deleted =
      isUuid(delayedId) &&
      (await this.db.transaction(async () => {
        if (!(await this.rows.deleteOwned(delayedId, threadId, ownerId)))
          return false;
        await this.signal(rootId, ownerId);
        return true;
      }));
    if (!deleted) throw httpError('DELAYED_NOT_FOUND');
  }

  /**
   * One pass (KD-6, AC-03.11): due rows without a refusal by term, a batch, each claimed in its own transaction, so a
   * failure of one is logged and leaves the rest due. `true` — the batch was full and some claim went through.
   */
  async pass(): Promise<boolean> {
    return passDueRows({
      due: await this.rows.listDue(this.clock.now(), SCHEDULE_PASS_BATCH),
      limit: SCHEDULE_PASS_BATCH,
      claim: (row) => this.claim(row.id, 'pass'),
      fieldsOf: (row) => this.fieldsOf(row),
      logger: this.logger,
      messages: {
        pass: 'delayed message pass',
        failed: 'delayed message claim failed',
      },
    });
  }

  /**
   * The claim of one row (due-row-pass.md): `hold` is the transaction's first write, then the rule decides on the row
   * as it is now. The send goes from the user in a savepoint; a disabled user's message is not sent and is
   * refused `not_accepted`, as a schedule's is. The same commit deletes the row or writes the
   * refusal. `undefined` — nothing was sent (the row is gone, another's, or refused and claimed by the pass);
   * otherwise the refusal, `null` when the message was accepted.
   */
  private claim(
    delayedId: string,
    source: ClaimSource,
    owner?: ClaimOwner,
  ): Promise<SendRefusal | null | undefined> {
    const startedAt = Date.now();
    return this.db.transaction(async () => {
      const row = await this.rows.hold(delayedId);
      const held =
        row !== undefined && (owner === undefined || ownedBy(row, owner))
          ? row
          : undefined;
      if (held === undefined || !claimSends(source, held)) {
        this.logger.info('delayed message not claimed', {
          delayedId,
          source,
          gone: held === undefined,
          refusal: held?.refusal ?? null,
        });
        return undefined;
      }
      const { text, files, tools, mentions, screen, installationId } =
        StoredDelayedMessageSchema.parse(held.message);
      const rootId = owner?.rootId ?? held.conversationId;
      const active = await this.identity.isActive(held.ownerId);
      const sent = active
        ? await inSavepoint(this.db, async () => {
            if (rootId !== held.conversationId) {
              await this.agents.sendWithoutKey(
                held.conversationId,
                held.ownerId,
                {
                  text,
                  installationId,
                  // An agent on a model takes no files, not even an empty list.
                  ...(files.length === 0
                    ? {}
                    : { files: files.map((file) => file.id) }),
                },
              );
              return;
            }
            await this.conversations.sendWithoutKey(
              held.conversationId,
              held.ownerId,
              {
                text,
                files: files.map((file) => file.id),
                tools: tools.map(toToolChoice),
                mentions,
                installationId,
                ...(screen === null ? {} : { screen }),
              },
            );
          })
        : undefined;
      const refusal =
        sent === undefined
          ? 'not_accepted'
          : sent.ok
            ? null
            : refusalOf(sent.error);
      if (refusal === null) await this.rows.delete(held.id);
      else await this.rows.refuse(held.id, refusal);
      await this.signal(rootId, held.ownerId);
      const fields = {
        ...this.fieldsOf(held),
        source,
        durationMs: Date.now() - startedAt,
      };
      if (sent === undefined)
        this.logger.warn('delayed message refused: owner disabled', {
          ...fields,
          refusal,
        });
      else if (sent.ok) this.logger.info('delayed message sent', fields);
      else
        this.logger.warn('delayed message refused', {
          ...fields,
          refusal,
          error: sent.error,
        });
      return refusal;
    });
  }

  /**
   * The root of the conversation whose delayed messages the owner reaches: his own conversation, or a subagent's one
   * that a CLI leads.
   */
  private async ownedRootId(
    conversationId: string,
    ownerId: string,
  ): Promise<string> {
    const task = isUuid(conversationId)
      ? await this.taskRows.find(conversationId)
      : undefined;
    const rootId =
      task?.type === CLI_AGENT_TASK_TYPE ? task.rootId : conversationId;
    await ownedRoot(this.conversationOps, rootId, ownerId);
    return rootId;
  }

  /** The conversation's live streams reread it with its delayed messages (DC-10), when the transaction commits. */
  private signal(threadId: string, ownerId: string): Promise<void> {
    return signalConversation(this.taskRows, {
      ownerId,
      event: { type: 'change', data: { threadId, kind: 'state' } },
    });
  }

  private fieldsOf(row: DelayedMessageRow) {
    return {
      delayedId: row.id,
      threadId: row.conversationId,
      ownerId: row.ownerId,
      sendAt: row.sendAt.toISOString(),
    };
  }
}

function ownedBy(row: DelayedMessageRow, owner: ClaimOwner): boolean {
  return (
    row.conversationId === owner.conversationId && row.ownerId === owner.ownerId
  );
}
