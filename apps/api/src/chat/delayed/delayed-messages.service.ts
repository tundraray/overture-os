import { Inject, Injectable, type OnModuleInit } from '@nestjs/common';

import { ConversationOperations, signalChange } from '@overture-os/agents';
import { LOGGER, type Logger } from '@overture-os/common';
import {
  toToolChoice,
  type DelayedMessage,
  type DelayMessageRequest,
  type SendDelayedResponse,
  type SendRefusal,
} from '@overture-os/contracts';
import {
  Db,
  DelayedMessagesRepository,
  RuntimeTasksRepository,
  type DelayedMessageRow,
} from '@overture-os/db';
import {
  BackgroundPasses,
  inSavepoint,
  passDueRows,
} from '@overture-os/runtime';

import { httpError, isUuid } from '../../common';
import { IdentityDirectory } from '../../identity';
import { DUE_PASS_BATCH, DUE_PASS_PERIOD_MS } from '../../runtime';
import { refusalOf } from '../send-refusal';
import { ConversationsService } from '../threads/conversations.service';
import { ownedRoot } from '../threads/owned-root';

import {
  claimSends,
  StoredDelayedMessageSchema,
  toDelayedMessage,
  type ClaimSource,
} from './delayed-message';

/** The owner and conversation a «send now» names: a row of another is as absent as a missing one. */
interface ClaimOwner {
  readonly conversationId: string;
  readonly ownerId: string;
}

/**
 * Delayed messages: the row as the user composed it, the pass over due rows and the claim of one row. A claim — of the
 * pass or of «send now» — holds the row, reads it again, sends the message through the chat's send without a key in a
 * savepoint and, in the same commit, deletes the row or writes the refusal on it, so a message leaves at most once.
 * Every change of a row tells the conversation's live streams (`change` of kind `state`). The log carries ids, the
 * term, the refusal and the send's error — never a text.
 */
@Injectable()
export class DelayedMessagesService implements OnModuleInit {
  private readonly logger: Logger;

  constructor(
    private readonly db: Db,
    @Inject(DelayedMessagesRepository)
    private readonly rows: DelayedMessagesRepository,
    private readonly conversations: ConversationsService,
    @Inject(ConversationOperations)
    private readonly conversationOps: ConversationOperations,
    private readonly identity: IdentityDirectory,
    @Inject(RuntimeTasksRepository)
    private readonly taskRows: RuntimeTasksRepository,
    @Inject(BackgroundPasses) private readonly passes: BackgroundPasses,
    @Inject(LOGGER) logger: Logger,
  ) {
    this.logger = logger.child({ service: 'chat.delayed' });
  }

  /** The pass runs in the runtime's loop with the period of the passes over terms. */
  onModuleInit(): void {
    this.passes.register({
      name: 'delayed-messages',
      periodMs: DUE_PASS_PERIOD_MS,
      pass: () => this.pass(),
    });
  }

  /**
   * POST /threads/:threadId/delayed: a term not after now is 400 `SEND_AT_PASSED`; the conversation is
   * the owner's (404 `THREAD_NOT_FOUND`), one with a CLI takes no delayed message, and the files and tools are checked
   * as a send checks them. The row keeps the mentions' references and the open document or file without snapshots: the
   * send at the term checks them and takes the snapshots. It keeps the computer it was written on too, whoever sends it
   * later.
   */
  async create(
    threadId: string,
    ownerId: string,
    { sendAt, text, files, tools, mentions = [], screen }: DelayMessageRequest,
    installationId: string | null,
  ): Promise<DelayedMessage> {
    const term = new Date(sendAt);
    if (term.getTime() <= Date.now()) {
      throw httpError('SEND_AT_PASSED');
    }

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

    return toDelayedMessage(row);
  }

  /**
   * POST /threads/:threadId/delayed/:delayedId/send: the same claim from the request, a refused row too. A row
   * that is missing or gone is 404 `DELAYED_NOT_FOUND`, a conversation the owner does not see 404 `THREAD_NOT_FOUND`.
   */
  async sendNow(
    threadId: string,
    delayedId: string,
    ownerId: string,
  ): Promise<SendDelayedResponse> {
    await ownedRoot(this.conversationOps, threadId, ownerId);

    const claimed = isUuid(delayedId)
      ? await this.claim(delayedId, 'now', {
          conversationId: threadId,
          ownerId,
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
    await ownedRoot(this.conversationOps, threadId, ownerId);

    const deleted =
      isUuid(delayedId) &&
      (await this.db.transaction(async () => {
        if (!(await this.rows.deleteOwned(delayedId, threadId, ownerId))) {
          return false;
        }

        await this.signal(threadId, ownerId);
        return true;
      }));

    if (!deleted) throw httpError('DELAYED_NOT_FOUND');
  }

  /**
   * One pass: due rows without a refusal by term, a batch, each claimed in its own transaction, so a
   * failure of one is logged and leaves the rest due. `true` — the batch was full and some claim went through.
   */
  async pass(): Promise<boolean> {
    return passDueRows({
      due: await this.rows.listDue(new Date(), DUE_PASS_BATCH),
      limit: DUE_PASS_BATCH,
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
   * The claim of one row: `hold` is the transaction's first write, then the rule decides on the row as it is now. The
   * send goes from the user in a savepoint; a disabled user's message is not sent and is refused `not_accepted`, as a
   * task's is. The same commit deletes the row or writes the refusal. `undefined` — nothing was sent (the row is
   * gone, another's, or refused and claimed by the pass); otherwise the refusal, `null` when the message was accepted.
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

      const active = await this.identity.isActive(held.ownerId);

      const sent = active
        ? await inSavepoint(this.db, async () => {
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

      const refusal = sendRefusal(sent);

      if (refusal === null) await this.rows.delete(held.id);
      else await this.rows.refuse(held.id, refusal);

      await this.signal(held.conversationId, held.ownerId);

      const fields = {
        ...this.fieldsOf(held),
        source,
        durationMs: Date.now() - startedAt,
      };

      if (sent === undefined) {
        this.logger.warn('delayed message refused: owner disabled', {
          ...fields,
          refusal,
        });
      } else if (sent.ok) {
        this.logger.info('delayed message sent', fields);
      } else {
        this.logger.warn('delayed message refused', {
          ...fields,
          refusal,
          error: sent.error,
        });
      }

      return refusal;
    });
  }

  /** The conversation's live streams reread it with its delayed messages, when the transaction commits. */
  private signal(threadId: string, ownerId: string): Promise<void> {
    return signalChange(this.taskRows, { ownerId, threadId, kind: 'state' });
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

/** Why a due message did not go out: `sent` is absent when its owner is not active; `null` — it was sent. */
function sendRefusal(
  sent: Awaited<ReturnType<typeof inSavepoint<void>>> | undefined,
) {
  if (sent === undefined) return 'not_accepted';

  return sent.ok ? null : refusalOf(sent.error);
}

function ownedBy(row: DelayedMessageRow, owner: ClaimOwner): boolean {
  return (
    row.conversationId === owner.conversationId && row.ownerId === owner.ownerId
  );
}
