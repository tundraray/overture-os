import {
  HistoryEventSchema,
  OUTLINE_TEXT_MAX_CHARS,
  ToolOutcomeSchema,
} from '@overture-os/contracts';
import {
  and,
  asc,
  count,
  desc,
  eq,
  getTableColumns,
  gt,
  gte,
  inArray,
  lt,
  lte,
  max,
  min,
  notExists,
  notInArray,
  or,
  sql,
} from 'drizzle-orm';
import { alias, type AnyPgColumn } from 'drizzle-orm/pg-core';
import type { Db } from '../db';
import {
  USER_MESSAGE_KINDS,
  conversations,
  files,
  messages,
  messageText,
} from '../schema';
import { isHiddenSnapshot } from './project-visibility';

/** One group of a run's ended calls (`runEntryCounts`). */
export interface RunEntryCount {
  readonly outcome: string | null;
  readonly refusalReason: string | null;
  readonly mcp: boolean;
  readonly count: number;
}

/** An entry as a read selects it; the kind and the content are checked by the reader. */
export interface MessageRow {
  readonly seq: number;
  readonly kind: string;
  readonly content: unknown;
  readonly createdAt: Date;
}

/** When a message of the user was written and on which computer; `null` — on none. */
export interface SentFromRow {
  readonly createdAt: Date;
  readonly installationId: string | null;
}

/** The content of an entry without the computers the user's messages were written on and the calls went to. */
const CONTENT_WITHOUT_COMPUTERS = sql`case
    when ${inArray(messages.kind, USER_MESSAGE_KINDS)} then ${messages.content} || '{"installationId": null}'
    when ${messages.kind} = 'action_call' then ${messages.content} #- '{call,installationId}'
    when ${messages.kind} = 'model_answer' then jsonb_set(${messages.content}, '{toolCalls}', coalesce((
      select jsonb_agg(call.value - 'installationId' order by call.ordinality)
        from jsonb_array_elements(${messages.content} -> 'toolCalls') with ordinality as call), '[]'))
    else ${messages.content} end`;

/** An entry of the outline: a `task`, a `user_message` or a `model_answer`, with the names of its attachments. */
export interface OutlineEntryRow {
  readonly seq: number;
  readonly kind: string;
  readonly text: string;
  readonly fileNames: string[];
  readonly createdAt: Date;
}

/** The entries an outline reads: the user's messages and the agent's answers. */
const OUTLINE_KINDS = [...USER_MESSAGE_KINDS, 'model_answer'];

/**
 * An entry to append with its promoted column: the call it is about; `createdAt` — the time an imported entry keeps
 * (history-organisation KD-6), now when absent.
 */
export type NewMessageRow = Pick<
  typeof messages.$inferInsert,
  'conversationId' | 'seq' | 'kind' | 'content' | 'callId' | 'createdAt'
>;

/** What a read of entries selects. */
const ENTRY_COLUMNS = {
  seq: messages.seq,
  kind: messages.kind,
  content: messages.content,
  createdAt: messages.createdAt,
};

const isResult = eq(messages.kind, 'tool_result');

/**
 * The result of a single call of the tool that ran: a built-in tool with `description` (not a list) that
 * ended with the subagent's answer or its failure — a refusal and an interrupt before it was sent ran nothing.
 */
function isSingleTaskResult(tool: string) {
  return and(
    isResult,
    sql`${messages.content} ->> 'tool' = ${tool}`,
    sql`${messages.content} ->> 'server' is null`,
    sql`${messages.content} -> 'args' -> 'description' is not null`,
    inArray(sql`${messages.content} ->> 'outcome'`, [
      ToolOutcomeSchema.enum.success,
      ToolOutcomeSchema.enum.tool_error,
    ]),
  );
}

/**
 * Drizzle queries of `messages`: an append-only history whose `seq` grows within the session (Invariant 5). Tool calls
 * live here too: a call is an item of its `model_answer`, and what happened to it are later call
 * records. No method opens a transaction, and none updates a row.
 */
export class MessagesRepository {
  constructor(private readonly db: Db) {}

  /** `seq` of the last entry; 0 for an empty history. */
  async lastSeq(taskId: string): Promise<number> {
    const [last] = await this.db.client
      .select({ seq: max(messages.seq) })
      .from(messages)
      .where(eq(messages.conversationId, taskId));
    return last?.seq ?? 0;
  }

  /**
   * Copies the entries `fromSeq` … `throughSeq` of one session into another — the same numbers, kinds, content, calls
   * and times, only without the user's computers; returns how many were copied.
   */
  async copy(
    fromId: string,
    toId: string,
    fromSeq: number,
    throughSeq: number,
  ): Promise<number> {
    const copied = await this.db.client.insert(messages).select(
      this.db.client
        .select({
          ...getTableColumns(messages),
          conversationId: sql<string>`${toId}::uuid`.as('conversation_id'),
          content: CONTENT_WITHOUT_COMPUTERS.as('content'),
        })
        .from(messages)
        .where(
          and(
            eq(messages.conversationId, fromId),
            gte(messages.seq, fromSeq),
            lte(messages.seq, throughSeq),
          ),
        ),
    );
    return copied.rowCount ?? 0;
  }

  /** Inserts the entries and returns them as read back, in no particular order. */
  insert(rows: readonly NewMessageRow[]): Promise<MessageRow[]> {
    return this.db.client
      .insert(messages)
      .values([...rows])
      .returning(ENTRY_COLUMNS);
  }

  /**
   * The entries after the boundary of the last `compaction` — its `throughSeq` — in order, or all of them before the
   * first one: the tail, the compaction entry itself and what follows it (context-compaction KD-5).
   */
  visible(taskId: string): Promise<MessageRow[]> {
    const boundary = sql`coalesce((
      select (m.content ->> 'throughSeq')::integer from ${messages} m
       where m.conversation_id = ${taskId} and m.kind = 'compaction'
       order by m.seq desc limit 1), 0)`;
    return this.db.client
      .select(ENTRY_COLUMNS)
      .from(messages)
      .where(
        and(eq(messages.conversationId, taskId), gt(messages.seq, boundary)),
      )
      .orderBy(asc(messages.seq));
  }

  /** Internal results belong to a procedure's parent rather than a separate public feed entry. */
  private notProcedureResult() {
    const operation = alias(messages, 'procedure_operation');
    return notExists(
      this.db.client
        .select({ seq: operation.seq })
        .from(operation)
        .where(
          and(
            eq(operation.conversationId, messages.conversationId),
            eq(operation.callId, messages.callId),
            eq(operation.kind, 'procedure_operation'),
          ),
        ),
    );
  }

  /** Entries with `seq` greater than `afterSeq` of any kind but `hiddenKinds`, in order, at most `limit`. */
  page(
    taskId: string,
    afterSeq: number,
    limit: number,
    hiddenKinds: readonly string[],
  ): Promise<MessageRow[]> {
    return this.db.client
      .select(ENTRY_COLUMNS)
      .from(messages)
      .where(
        and(
          eq(messages.conversationId, taskId),
          gt(messages.seq, afterSeq),
          notInArray(messages.kind, [...hiddenKinds]),
          or(sql`${messages.kind} <> 'tool_result'`, this.notProcedureResult()),
        ),
      )
      .orderBy(asc(messages.seq))
      .limit(limit);
  }

  /**
   * The last `limit` entries of any kind but `hiddenKinds` with `seq` less than `beforeSeq` (all of them without it),
   * newest first: a window read backwards by the primary key (live-feed KD-5).
   */
  pageBefore(
    taskId: string,
    beforeSeq: number | undefined,
    limit: number,
    hiddenKinds: readonly string[],
  ): Promise<MessageRow[]> {
    return this.db.client
      .select(ENTRY_COLUMNS)
      .from(messages)
      .where(
        and(
          eq(messages.conversationId, taskId),
          beforeSeq === undefined ? undefined : lt(messages.seq, beforeSeq),
          notInArray(messages.kind, [...hiddenKinds]),
          or(sql`${messages.kind} <> 'tool_result'`, this.notProcedureResult()),
        ),
      )
      .orderBy(desc(messages.seq))
      .limit(limit);
  }

  /**
   * The successful `tool_result` entries of the named tools and the first `user_message` after each of them, in
   * order (live-feed KD-6): what the record in focus and a test run's summary read instead of the whole history.
   */
  successfulResults(
    taskId: string,
    tools: readonly string[],
  ): Promise<MessageRow[]> {
    if (tools.length === 0) return Promise.resolve([]);
    const isSuccessOf = (table: { kind: AnyPgColumn; content: AnyPgColumn }) =>
      and(
        eq(table.kind, 'tool_result'),
        inArray(sql`${table.content} ->> 'tool'`, [...tools]),
        sql`${table.content} ->> 'outcome' = ${ToolOutcomeSchema.enum.success}`,
      );
    const result = alias(messages, 'result');
    const answer = alias(messages, 'answer');
    const answers = this.db.client
      .select({ seq: min(answer.seq) })
      .from(result)
      .innerJoin(
        answer,
        and(
          eq(answer.conversationId, result.conversationId),
          eq(answer.kind, 'user_message'),
          gt(answer.seq, result.seq),
        ),
      )
      .where(and(eq(result.conversationId, taskId), isSuccessOf(result)))
      .groupBy(result.seq);
    return this.db.client
      .select(ENTRY_COLUMNS)
      .from(messages)
      .where(
        and(
          eq(messages.conversationId, taskId),
          or(
            isSuccessOf(messages),
            and(
              eq(messages.kind, 'user_message'),
              inArray(messages.seq, answers),
            ),
          ),
        ),
      )
      .orderBy(asc(messages.seq));
  }

  /** Every entry with `seq` greater than `seq`, in order: what was appended since. */
  after(taskId: string, seq: number): Promise<MessageRow[]> {
    return this.db.client
      .select(ENTRY_COLUMNS)
      .from(messages)
      .where(and(eq(messages.conversationId, taskId), gt(messages.seq, seq)))
      .orderBy(asc(messages.seq));
  }

  /** Every entry through `throughSeq`, in order. */
  through(taskId: string, throughSeq: number): Promise<MessageRow[]> {
    return this.db.client
      .select(ENTRY_COLUMNS)
      .from(messages)
      .where(
        and(eq(messages.conversationId, taskId), lte(messages.seq, throughSeq)),
      )
      .orderBy(asc(messages.seq));
  }

  /**
   * The last message of the user to the session and to each one above it, up to the root, with the computer it was
   * written on; a session he has not written to is absent. `until` — only what was written by then.
   */
  lastSentFrom(conversationId: string, until?: Date): Promise<SentFromRow[]> {
    const chain = sql`(with recursive chain (id, parent_id) as (
        select own.id, own.parent_id from ${conversations} own where own.id = ${conversationId}
        union all
        select above.id, above.parent_id
          from ${conversations} above join chain on above.id = chain.parent_id
      ) select id from chain)`;
    return this.db.client
      .selectDistinctOn([messages.conversationId], {
        createdAt: messages.createdAt,
        installationId: sql<
          string | null
        >`${messages.content} ->> 'installationId'`,
      })
      .from(messages)
      .where(
        and(
          inArray(messages.conversationId, chain),
          inArray(messages.kind, USER_MESSAGE_KINDS),
          sql`${messages.content} ? 'installationId'`,
          until === undefined ? undefined : lte(messages.createdAt, until),
        ),
      )
      .orderBy(messages.conversationId, desc(messages.seq));
  }

  /** The session's last `limit` messages, `task` or `user_message` entries, newest first (read-marks KD-5). */
  lastMessages(taskId: string, limit: number): Promise<MessageRow[]> {
    return this.db.client
      .select(ENTRY_COLUMNS)
      .from(messages)
      .where(
        and(
          eq(messages.conversationId, taskId),
          inArray(messages.kind, USER_MESSAGE_KINDS),
        ),
      )
      .orderBy(desc(messages.seq))
      .limit(limit);
  }

  /**
   * The outline of a session (history-organisation KD-7): its user messages and the answers with text or
   * without calls, by `seq`, one range of the primary key. A row carries the start of the text and the names of
   * the attachments but the snapshots hidden from their owner; the content of the other entries is never read.
   */
  outline(taskId: string): Promise<OutlineEntryRow[]> {
    const text = messageText(messages.content);
    const attached = this.db.client
      .select({
        names: sql<
          string[]
        >`coalesce(jsonb_agg(file.value ->> 'name' order by file.ordinality), '[]'::jsonb)`.as(
          'names',
        ),
      })
      .from(
        sql`jsonb_array_elements(${messages.content} -> 'files') with ordinality as file`,
      )
      .where(
        notExists(
          this.db.client
            .select({ id: files.id })
            .from(files)
            .where(
              and(
                sql`${files.id} = (file.value ->> 'id')::uuid`,
                isHiddenSnapshot,
              ),
            ),
        ),
      )
      .as('attached');
    return this.db.client
      .select({
        seq: messages.seq,
        kind: messages.kind,
        text: sql<string>`left(${text}, ${OUTLINE_TEXT_MAX_CHARS})`,
        fileNames: attached.names,
        createdAt: messages.createdAt,
      })
      .from(messages)
      .innerJoinLateral(attached, sql`true`)
      .where(
        and(
          eq(messages.conversationId, taskId),
          inArray(messages.kind, OUTLINE_KINDS),
          sql`(${messages.kind} <> 'model_answer' or ((${text} <> '' or jsonb_array_length(${messages.content} -> 'toolCalls') = 0) and ${messages.content} -> 'parentCallId' is null))`,
        ),
      )
      .orderBy(asc(messages.seq));
  }

  /** The text of the user's message at `seq` — a `task` or `user_message` entry; `undefined` for none. */
  async messageTextAt(
    conversationId: string,
    seq: number,
  ): Promise<string | undefined> {
    const [row] = await this.db.client
      .select({ text: sql<string>`${messageText(messages.content)}` })
      .from(messages)
      .where(
        and(
          eq(messages.conversationId, conversationId),
          eq(messages.seq, seq),
          inArray(messages.kind, USER_MESSAGE_KINDS),
        ),
      );
    return row?.text;
  }

  /**
   * Whether a call of the built-in tool succeeded after the session's last message (turn-context KD-4): read from
   * the table, whatever was compacted since.
   */
  async succeededSinceLastMessage(
    taskId: string,
    tool: string,
  ): Promise<boolean> {
    const lastMessageSeq = this.db.client
      .select({ seq: max(messages.seq) })
      .from(messages)
      .where(
        and(
          eq(messages.conversationId, taskId),
          inArray(messages.kind, ['task', 'user_message']),
        ),
      );
    const [row] = await this.db.client
      .select({ seq: messages.seq })
      .from(messages)
      .where(
        and(
          eq(messages.conversationId, taskId),
          isResult,
          sql`${messages.content} ->> 'tool' = ${tool}`,
          sql`${messages.content} ->> 'server' is null`,
          sql`${messages.content} ->> 'outcome' = ${ToolOutcomeSchema.enum.success}`,
          sql`${messages.seq} > (${lastMessageSeq})`,
        ),
      )
      .limit(1);
    return row !== undefined;
  }

  /**
   * Whether the session has a `model_answer` after its last compaction — its own `compaction` entry or the `compacted`
   * event of its CLI — or any one when it has none (context-compaction KD-10, the view's `compactable`).
   */
  async answeredSinceCompaction(taskId: string): Promise<boolean> {
    const lastCompactionSeq = this.db.client
      .select({ seq: sql<number>`coalesce(max(${messages.seq}), 0)` })
      .from(messages)
      .where(
        and(
          eq(messages.conversationId, taskId),
          or(
            eq(messages.kind, 'compaction'),
            and(
              eq(messages.kind, 'event'),
              sql`${messages.content} ->> 'event' = ${HistoryEventSchema.enum.compacted}`,
            ),
          ),
        ),
      );
    const [row] = await this.db.client
      .select({ seq: messages.seq })
      .from(messages)
      .where(
        and(
          eq(messages.conversationId, taskId),
          eq(messages.kind, 'model_answer'),
          sql`${messages.content} -> 'parentCallId' is null`,
          sql`${messages.seq} > (${lastCompactionSeq})`,
        ),
      )
      .limit(1);
    return row !== undefined;
  }

  /** The ids of every call of the conversation that has a record. */
  async callIds(taskId: string): Promise<string[]> {
    const rows = await this.db.client
      .selectDistinct({ callId: messages.callId })
      .from(messages)
      .where(eq(messages.conversationId, taskId));
    return rows.flatMap(({ callId }) => (callId === null ? [] : [callId]));
  }

  /** The records of the given calls, in order: only call records carry a `call_id`. */
  async callRecords(
    taskId: string,
    callIds: readonly string[],
  ): Promise<MessageRow[]> {
    if (callIds.length === 0) return [];
    return this.db.client
      .select(ENTRY_COLUMNS)
      .from(messages)
      .where(
        and(
          eq(messages.conversationId, taskId),
          inArray(messages.callId, [...callIds]),
        ),
      )
      .orderBy(asc(messages.seq));
  }

  /** The operations and their call records of the given procedure parents. */
  procedureRecords(
    taskId: string,
    parentIds: readonly string[],
  ): Promise<MessageRow[]> {
    if (parentIds.length === 0) return Promise.resolve([]);
    const operation = alias(messages, 'operation');
    const ids = this.db.client
      .select({ callId: operation.callId })
      .from(operation)
      .where(
        and(
          eq(operation.conversationId, taskId),
          eq(operation.kind, 'procedure_operation'),
          inArray(sql<string>`${operation.content} ->> 'procedureCallId'`, [
            ...parentIds,
          ]),
        ),
      );
    return this.db.client
      .select(ENTRY_COLUMNS)
      .from(messages)
      .where(
        and(eq(messages.conversationId, taskId), inArray(messages.callId, ids)),
      )
      .orderBy(asc(messages.seq));
  }

  /** Seq of the answer or procedure operation that requested the call. */
  async answerSeqOf(
    taskId: string,
    callId: string,
  ): Promise<number | undefined> {
    const [answer] = await this.db.client
      .select({ seq: messages.seq })
      .from(messages)
      .where(
        and(
          eq(messages.conversationId, taskId),
          or(
            and(
              eq(messages.kind, 'model_answer'),
              sql`${messages.content} -> 'toolCalls' @> ${JSON.stringify([{ callId }])}::jsonb`,
            ),
            and(
              eq(messages.kind, 'procedure_operation'),
              eq(messages.callId, callId),
            ),
          ),
        ),
      )
      .orderBy(desc(messages.seq))
      .limit(1);
    return answer?.seq;
  }

  /** All requested calls, including a procedure's operations: a child's report count. */
  async toolCallCount(taskId: string): Promise<number> {
    const [row] = await this.db.client
      .select({
        calls: sql<number>`coalesce(sum(case when ${messages.kind} = 'model_answer' then jsonb_array_length(${messages.content} -> 'toolCalls') else 1 end), 0)::int`,
      })
      .from(messages)
      .where(
        and(
          eq(messages.conversationId, taskId),
          inArray(messages.kind, ['model_answer', 'procedure_operation']),
        ),
      );
    return row?.calls ?? 0;
  }

  /**
   * The ended calls (`tool_result`) of a run's tasks — the run and every task under it — counted by outcome, refusal
   * reason and whether an MCP server answered.
   */
  runEntryCounts(taskIds: readonly string[]): Promise<RunEntryCount[]> {
    const outcome = sql<string | null>`${messages.content} ->> 'outcome'`;
    const refusalReason = sql<
      string | null
    >`${messages.content} ->> 'refusalReason'`;
    const mcp = sql<boolean>`(${messages.content} ->> 'server') is not null`;
    return this.db.client
      .select({
        outcome,
        refusalReason,
        mcp,
        count: sql<number>`count(*)::int`,
      })
      .from(messages)
      .where(and(inArray(messages.conversationId, [...taskIds]), isResult))
      .groupBy(outcome, refusalReason, mcp);
  }

  /** The text of each session's first `task` entry — its assignment. */
  taskTexts(
    taskIds: readonly string[],
  ): Promise<{ conversationId: string; text: string }[]> {
    if (taskIds.length === 0) return Promise.resolve([]);
    return this.db.client
      .selectDistinctOn([messages.conversationId], {
        conversationId: messages.conversationId,
        text: sql<string>`${messages.content} ->> 'text'`,
      })
      .from(messages)
      .where(
        and(
          inArray(messages.conversationId, [...taskIds]),
          eq(messages.kind, 'task'),
        ),
      )
      .orderBy(messages.conversationId, asc(messages.seq));
  }

  /**
   * How many single assignments each subagent got from the agent's calls of the tool, whatever was
   * compacted since. List items and refused or interrupted calls do not count.
   */
  singleTaskRuns(
    taskId: string,
    tool: string,
  ): Promise<{ subagent: string; runs: number }[]> {
    const subagent = sql<string>`${messages.content} -> 'args' ->> 'subagentType'`;
    return this.db.client
      .select({ subagent, runs: count() })
      .from(messages)
      .where(and(eq(messages.conversationId, taskId), isSingleTaskResult(tool)))
      .groupBy(subagent);
  }

  /**
   * The subagent task of the last single call of the tool to the named subagent that finished;
   * `undefined` — none yet.
   */
  async lastSingleTask(
    taskId: string,
    tool: string,
    subagent: string,
  ): Promise<string | undefined> {
    const [row] = await this.db.client
      .select({
        childTaskId: sql<string | null>`${messages.content} ->> 'childTaskId'`,
      })
      .from(messages)
      .where(
        and(
          eq(messages.conversationId, taskId),
          isSingleTaskResult(tool),
          sql`${messages.content} -> 'args' ->> 'subagentType' = ${subagent}`,
          this.notProcedureResult(),
        ),
      )
      .orderBy(desc(messages.seq))
      .limit(1);
    return row?.childTaskId ?? undefined;
  }
}
