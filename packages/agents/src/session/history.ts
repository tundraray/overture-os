import { Inject, Injectable } from '@nestjs/common';

import {
  CALL_RECORD_KINDS,
  chosenRecords,
  HistoryEntryKindSchema,
  type ChipRecord,
  type HistoryEntryKind,
} from '@overture-os/contracts';
import { MessagesRepository, type MessageRow } from '@overture-os/db';

import {
  callIdOf,
  HistoryContentSchemas,
  type HistoryContent,
  type HistoryEntry,
} from './history-entries';

/** An entry to append: its kind and its content. */
export type NewHistoryEntry = {
  readonly [K in HistoryEntryKind]: {
    readonly kind: K;
    readonly content: HistoryContent<K>;
    /** When it happened; absent — now. */
    readonly createdAt?: Date;
  };
}[HistoryEntryKind];

/** A record of one call (`CALL_RECORD_KINDS`). */
export type CallRecord = Extract<
  HistoryEntry,
  { kind: (typeof CALL_RECORD_KINDS)[number] }
>;

/**
 * The kinds the user does not read as entries: the records of a call after its opening, which `history` folds onto the
 * call's state, a procedure's operations, and platform messages, which only the model reads.
 */
const HIDDEN_KINDS = [
  ...CALL_RECORD_KINDS.filter(
    (kind) => kind !== 'tool_result' && kind !== 'action_call',
  ),
  'platform_message',
] as const;

/** An entry a history page shows. */
export type PageEntry = Exclude<
  HistoryEntry,
  { kind: (typeof HIDDEN_KINDS)[number] }
>;

/** A user's message: the first one or a later one. */
export type UserMessageEntry = Extract<
  HistoryEntry,
  { kind: 'task' | 'user_message' }
>;

/** Reads a row back as an entry; the content is checked against the schema of its kind. */
function toEntry(row: MessageRow): HistoryEntry {
  const kind = HistoryEntryKindSchema.parse(row.kind);
  const content = HistoryContentSchemas[kind].parse(row.content);
  // The kind and its content were checked together just above; TypeScript cannot correlate them.
  return {
    seq: row.seq,
    kind,
    createdAt: row.createdAt,
    content,
  } as HistoryEntry;
}

/**
 * The history of a session as entries, over the queries of `MessagesRepository`, inside the
 * caller's transaction: an entry is written with its promoted column and read back checked against
 * the schema of its kind. Tool calls live here too: a call is an item of its `model_answer`, and what
 * happened to it are later call records. Reads that give no entry — a count, a `seq`, the calls of many
 * sessions — go to the repository directly. No method opens a transaction.
 */
@Injectable()
export class History {
  constructor(
    @Inject(MessagesRepository)
    private readonly rows: MessagesRepository,
  ) {}

  /**
   * Appends the entries in order with `seq` = `max(seq) + 1`, `+ 2`, …: history is written only in a
   * step's commit or its `guard`, and an agent runs one step at a time, by a hook of an interrupt or the task's end in
   * the transaction that fences the step, or by the intake of a CLI's events, which holds the task's row. Returns the
   * appended entries.
   */
  async append(
    taskId: string,
    entries: readonly NewHistoryEntry[],
  ): Promise<HistoryEntry[]> {
    if (entries.length === 0) return [];

    const lastSeq = await this.rows.lastSeq(taskId);

    const rows = await this.rows.insert(
      entries.map((entry, index) => ({
        conversationId: taskId,
        seq: lastSeq + index + 1,
        kind: entry.kind,
        content: entry.content,
        callId: callIdOf(entry),
        createdAt: entry.createdAt,
      })),
    );

    return rows.sort((a, b) => a.seq - b.seq).map(toEntry);
  }

  /**
   * What a step works on: the entries after the boundary of the last `compaction` — its tail, the compaction
   * entry and what follows it — or all of them before the first one. The model sees
   * nothing earlier, and the only open calls earlier are the parked ones (`readParkedCalls`).
   */
  async visible(taskId: string): Promise<HistoryEntry[]> {
    return (await this.rows.visible(taskId)).map(toEntry);
  }

  /** Every entry, in order. */
  async all(taskId: string): Promise<HistoryEntry[]> {
    return (await this.rows.all(taskId)).map(toEntry);
  }

  /** Every entry with `seq` greater than `afterSeq`, in order. */
  async after(taskId: string, afterSeq: number): Promise<HistoryEntry[]> {
    return (await this.rows.after(taskId, afterSeq)).map(toEntry);
  }

  /** A page for the user: entries with `seq` greater than `afterSeq`, in order, at most `limit`. */
  async page(
    taskId: string,
    afterSeq: number,
    limit: number,
  ): Promise<PageEntry[]> {
    const rows = await this.rows.page(taskId, afterSeq, limit, HIDDEN_KINDS);
    // The hidden kinds are filtered out by the query.
    return rows.map(toEntry) as PageEntry[];
  }

  /**
   * A window for the user read backwards: the last `limit` shown entries before `beforeSeq`
   * (of the whole history without it), in order.
   */
  async pageBefore(
    taskId: string,
    beforeSeq: number | undefined,
    limit: number,
  ): Promise<PageEntry[]> {
    const rows = await this.rows.pageBefore(
      taskId,
      beforeSeq,
      limit,
      HIDDEN_KINDS,
    );

    // The hidden kinds are filtered out by the query, which reads newest first.
    return rows.reverse().map(toEntry) as PageEntry[];
  }

  /** The last `limit` entries before `beforeSeq` with the cards of the calls, in order, whatever was compacted since. */
  async cardsPageBefore(
    taskId: string,
    beforeSeq: number | undefined,
    limit: number,
  ): Promise<HistoryEntry[]> {
    const rows = await this.rows.pageBefore(
      taskId,
      beforeSeq,
      limit,
      HIDDEN_KINDS.filter((kind) => kind !== 'tool_confirmation'),
    );

    return rows.reverse().map(toEntry);
  }

  /** The successful results of the named tools and the user's first message after each, in order. */
  async successfulResults(
    taskId: string,
    tools: readonly string[],
  ): Promise<
    Extract<HistoryEntry, { kind: 'tool_result' | 'user_message' }>[]
  > {
    const rows = await this.rows.successfulResults(taskId, tools);
    // The query selects only these two kinds.
    return rows.map(toEntry) as Extract<
      HistoryEntry,
      { kind: 'tool_result' | 'user_message' }
    >[];
  }

  /**
   * The session's assignment: the text of its `task` entry, its first own entry. A session without one is broken.
   */
  async taskText(taskId: string): Promise<string> {
    return (await this.task(taskId)).text;
  }

  /** The session's first entry, its task: the text and the files a restart repeats. */
  async task(taskId: string): Promise<HistoryContent<'task'>> {
    const [first] = await this.through(taskId, 1);
    if (first?.kind !== 'task') {
      throw new Error(`Session ${taskId} has no task entry first`);
    }

    return first.content;
  }

  /**
   * The records chosen for the message a tool call answers: of the session's last `task` or `user_message` entry
   * before the `model_answer` that requested the call, whatever was compacted since; empty — that message carries
   * none, so the records of an earlier message never reach a later one.
   */
  async answeredRecords(taskId: string, callId: string): Promise<ChipRecord[]> {
    const answerSeq = await this.rows.answerSeqOf(taskId, callId);
    if (answerSeq === undefined) {
      throw new Error(`No answer of agent ${taskId} requested call ${callId}`);
    }

    const message = (await this.through(taskId, answerSeq)).findLast(
      (
        entry,
      ): entry is Extract<HistoryEntry, { kind: 'task' | 'user_message' }> =>
        entry.kind === 'task' || entry.kind === 'user_message',
    );

    return chosenRecords(message?.content.tools ?? []);
  }

  /**
   * The session's last message: its last `task` or `user_message` entry, whatever was compacted since; `undefined`
   * for a session without one.
   */
  async lastMessage(taskId: string): Promise<UserMessageEntry | undefined> {
    const [last] = await this.lastMessages(taskId, 1);
    return last;
  }

  /**
   * The session's last `limit` messages — `task` or `user_message` entries — oldest first, whatever was compacted
   * since.
   */
  async lastMessages(
    taskId: string,
    limit: number,
  ): Promise<UserMessageEntry[]> {
    const rows = await this.rows.lastMessages(taskId, limit);
    // The query selects only these two kinds.
    return rows.reverse().map((row) => toEntry(row) as UserMessageEntry);
  }

  /** Every entry through `throughSeq`, in order: the parent's part of a fork's history. */
  async through(taskId: string, throughSeq: number): Promise<HistoryEntry[]> {
    return (await this.rows.through(taskId, throughSeq)).map(toEntry);
  }

  /** The operation records of the page's procedures, regardless of the window. */
  async procedureRecords(
    taskId: string,
    parentIds: readonly string[],
  ): Promise<CallRecord[]> {
    const rows = await this.rows.procedureRecords(taskId, parentIds);
    return rows.map(toEntry) as CallRecord[];
  }

  /** The records of the calls put before the user that have no result yet, in order, whatever was compacted since. */
  async unansweredCards(taskId: string): Promise<CallRecord[]> {
    const rows = await this.rows.unansweredCards(taskId);
    return rows.map(toEntry) as CallRecord[];
  }

  /** The records of the given calls, in order. */
  async callRecords(
    taskId: string,
    callIds: readonly string[],
  ): Promise<CallRecord[]> {
    const rows = await this.rows.callRecords(taskId, callIds);
    // Only call records carry a `call_id` (`messages_call_id_check`).
    return rows.map(toEntry) as CallRecord[];
  }
}
