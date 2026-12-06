import { Inject, Injectable } from '@nestjs/common';
import { ConversationOperations } from '@overture-os/agents';
import { LOGGER, type Logger } from '@overture-os/common';
import {
  type HistoryEntry,
  type PromptHistoryQuery,
  type PromptHistoryResponse,
  type PromptHistoryRow,
  SEARCH_PAGE_SIZE,
} from '@overture-os/contracts';
import {
  ConversationSearchRepository,
  MessagesRepository,
  MessageStarsRepository,
  type SentTextInput,
  type SentTextRow,
} from '@overture-os/db';
import { z } from 'zod';
import {
  CursorTimeSchema,
  decodeCursor,
  encodeCursor,
} from '../../common/opaque-cursor';
import { parseHeadline } from '../search/search-snippet';
import { ownedRoot } from '../threads/owned-root';
import { httpError } from '../../common/api-error';

/**
 * Position of the last row of a page: its group (`s` — starred), its time in ms, its key, and `l` when the pages
 * are of the loose query.
 */
const PromptCursorSchema = z.strictObject({
  s: z.boolean(),
  u: CursorTimeSchema,
  i: z.string().min(1),
  l: z.literal(true).optional(),
});
type PromptCursor = z.infer<typeof PromptCursorSchema>;

const SEQ_PATTERN = /^(0|[1-9]\d{0,9})$/;
const MAX_SEQ = 2 ** 31 - 1;

/** The `seq` of the path, or `undefined` for one that names no entry. */
function seqOf(seq: string): number | undefined {
  if (!SEQ_PATTERN.test(seq)) return undefined;
  const value = Number(seq);
  return value <= MAX_SEQ ? value : undefined;
}

function toPrompt(row: SentTextRow): PromptHistoryRow {
  return {
    text: row.text,
    marks: row.headline === null ? [] : parseHeadline(row.headline).marks,
    threadId: row.threadId,
    seq: row.seq,
    threadTitle: row.threadTitle,
    sentAt: row.at,
    starred: row.starred,
  };
}

/**
 * The employee's sent texts and their stars (composer-context design-server.md, C3 «мои промпты», KD-4, KD-5): the
 * one place of the rule of the starred — the history page, putting and taking off a star, and which messages of a
 * feed window are starred. A star lies only on a message of the employee's own live conversation; a text is
 * starred while a star lies on at least one such message of it (Invariant 5). No text of a message or a query
 * reaches the log.
 */
@Injectable()
export class PromptsService {
  private readonly logger: Logger;

  constructor(
    @Inject(ConversationSearchRepository)
    private readonly sentTexts: ConversationSearchRepository,
    @Inject(MessageStarsRepository)
    private readonly stars: MessageStarsRepository,
    @Inject(MessagesRepository) private readonly messages: MessagesRepository,
    @Inject(ConversationOperations)
    private readonly conversationOps: ConversationOperations,
    @Inject(LOGGER) logger: Logger,
  ) {
    this.logger = logger.child({ service: 'chat.prompts' });
  }

  /**
   * One page of the sent texts: a malformed cursor → 400 `INVALID_CURSOR`, a `threadId` that is not the owner's live
   * conversation → 404 `THREAD_NOT_FOUND`. A first page the strict query leaves empty is read again by the loose
   * one, as the conversation search does, and its cursor keeps that mode.
   */
  async page(
    ownerId: string,
    { q, threadId, cursor }: PromptHistoryQuery,
  ): Promise<PromptHistoryResponse> {
    const position =
      cursor === undefined
        ? undefined
        : decodeCursor(cursor, PromptCursorSchema, () =>
            httpError('INVALID_CURSOR'),
          );
    if (threadId !== undefined)
      await ownedRoot(this.conversationOps, threadId, ownerId);
    const query = q === undefined || q === '' ? undefined : q;
    const input: SentTextInput = {
      ownerId,
      query,
      threadId,
      after: position && {
        starred: position.s,
        at: new Date(position.u),
        key: position.i,
      },
      loose: position?.l === true,
      limit: SEARCH_PAGE_SIZE,
    };
    let rows = await this.sentTexts.prompts(input);
    let loose = input.loose;
    if (rows.length === 0 && position === undefined && query !== undefined) {
      rows = await this.sentTexts.prompts({ ...input, loose: true });
      loose = true;
    }
    if (loose)
      this.logger.info('prompt history answered by the loose query', {
        ownerId,
        threadId: threadId ?? null,
        hasCursor: position !== undefined,
        count: Math.min(rows.length, SEARCH_PAGE_SIZE),
      });
    const page = rows.slice(0, SEARCH_PAGE_SIZE);
    const last = page.at(-1);
    return {
      prompts: page.map(toPrompt),
      nextCursor:
        rows.length > SEARCH_PAGE_SIZE && last
          ? encodeCursor({
              s: last.starred,
              u: new Date(last.at).getTime(),
              i: last.key,
              ...(loose ? { l: true } : {}),
            } satisfies PromptCursor)
          : null,
    };
  }

  /** Stars the employee's message at `seq` of their conversation; a repeat changes nothing. */
  async star(threadId: string, ownerId: string, seq: string): Promise<void> {
    const at = await this.ownMessage(threadId, ownerId, seq);
    await this.stars.star(threadId, at.seq);
    this.logger.info('message starred', { ownerId, threadId, seq: at.seq });
  }

  /** Takes the star off every message of the employee with the text of the message at `seq` (DC-12). */
  async unstar(threadId: string, ownerId: string, seq: string): Promise<void> {
    const at = await this.ownMessage(threadId, ownerId, seq);
    const removed = await this.stars.unstarText(ownerId, at.text);
    this.logger.info('text unstarred', {
      ownerId,
      threadId,
      seq: at.seq,
      removed,
    });
  }

  /** The `seq` of the window's messages whose text is starred, for the conversation's view. */
  starredSeqs(
    threadId: string,
    ownerId: string,
    entries: readonly Pick<HistoryEntry, 'seq'>[],
  ): Promise<number[]> {
    return this.stars.starredSeqs(
      threadId,
      ownerId,
      entries.map((entry) => entry.seq),
    );
  }

  /**
   * The employee's message at `seq` of their live conversation: 404 `THREAD_NOT_FOUND` as for the conversation,
   * 404 `MESSAGE_NOT_FOUND` — no `task` or `user_message` entry of its root at `seq`.
   */
  private async ownMessage(
    threadId: string,
    ownerId: string,
    seqParam: string,
  ): Promise<{ seq: number; text: string }> {
    await ownedRoot(this.conversationOps, threadId, ownerId);
    const seq = seqOf(seqParam);
    const text =
      seq === undefined
        ? undefined
        : await this.messages.messageTextAt(threadId, seq);
    if (seq === undefined || text === undefined)
      throw httpError('MESSAGE_NOT_FOUND');
    return { seq, text };
  }
}
