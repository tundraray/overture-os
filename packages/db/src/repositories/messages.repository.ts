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
  ne,
  notExists,
  notInArray,
  or,
  sql,
  type SQL,
} from 'drizzle-orm';
import { alias, type AnyPgColumn } from 'drizzle-orm/pg-core';

import {
  HistoryEventSchema,
  OUTLINE_TEXT_MAX_CHARS,
  RUN_CODE_TOOL,
  SCRIPT_TOOL_PREFIX,
  ToolOutcomeSchema,
  type ToolOutcome,
  type ToolSource,
  type TurnActivityInput,
  type TurnEndInput,
} from '@overture-os/contracts';

import type { Db } from '../db';
import {
  agents,
  agentVersions,
  conversations,
  files,
  identityUsers,
  messages,
  messageText,
  runtimeTasks,
  toolResults,
  USER_MESSAGE_KINDS,
} from '../schema';
import { literal } from '../schema/helpers';

import { isHiddenSnapshot } from './project-visibility';

/** One group of a run's ended calls (`runEntryCounts`). */
export interface RunEntryCount {
  readonly outcome: string | null;
  readonly refusalReason: string | null;
  readonly mcp: boolean;
  readonly count: number;
  /** The characters of the full results. */
  readonly chars: number;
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

/**
 * The content of an entry as a copy of the history holds it: without the computers the user's messages were written on
 * and the calls went to, and without the task that sent a message.
 */
const COPIED_CONTENT = sql`case
    when ${inArray(messages.kind, USER_MESSAGE_KINDS)} then ${messages.content} - 'trackerTaskId' || '{"installationId": null}'
    when ${messages.kind} = 'action_call' then ${messages.content} #- '{call,installationId}'
    when ${messages.kind} = 'model_answer' then jsonb_set(${messages.content}, '{toolCalls}', coalesce((
      select jsonb_agg(call.value - 'installationId' order by call.ordinality)
        from jsonb_array_elements(${messages.content} -> 'toolCalls') with ordinality as call), '[]'))
    else ${messages.content} end`;

/** The words of an entry, a `task`, a `user_message` or a `model_answer`, with the names of its attachments. */
export interface EntryTextRow {
  readonly seq: number;
  readonly kind: string;
  readonly text: string;
  readonly fileNames: string[];
  readonly createdAt: Date;
}

/** An entry with only what tells where a turn ends and which activities it is about. */
export interface TurnEntryRow {
  readonly seq: number;
  readonly entry: TurnEndInput & TurnActivityInput;
}

/** The place of a send in the order of all of them: its time in microseconds, its conversation and its number there. */
export type SentChangePosition = {
  readonly sentMicros: number;
  readonly conversationId: string;
  readonly seq: number;
};

/** An external change or the run of a changing script an agent sent, with the decision it went by and its outcome. */
export type SentChangeRow = SentChangePosition & {
  readonly callId: string;
  readonly tool: string;
  readonly server: string | null;
  readonly args: unknown;
  /** The permission the call went by; `null` — the user's answer on its card. */
  readonly grant: unknown;
  /** `null` while the call runs. */
  readonly outcome: string | null;
  readonly refusalReason: string | null;
  readonly userId: string;
  readonly userName: string;
  readonly userEmail: string;
  readonly rootId: string;
  readonly rootType: string;
  /** The name of the agent's record. */
  readonly agent: string;
};

/** The entries an outline reads: the user's messages and the agent's answers. */
const OUTLINE_KINDS = [...USER_MESSAGE_KINDS, 'model_answer'];

/**
 * An entry to append with its promoted column: the call it is about; `createdAt` — the time an imported entry keeps,
 * now when absent.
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

/** The result of a call of the built-in tool with one of these outcomes. */
const isBuiltinResult = (tool: string, ...outcomes: ToolOutcome[]) =>
  and(
    isResult,
    sql`${messages.content} ->> 'tool' = ${tool}`,
    sql`${messages.content} ->> 'server' is null`,
    inArray(sql`${messages.content} ->> 'outcome'`, outcomes),
  );

/**
 * The result of a single call of the tool that started its subagent: a built-in tool with `description` (not a list).
 * A call of the model closes with the start, an operation's of a procedure with the subagent's answer or its failure; a
 * refusal and an interrupt before it was sent started nothing.
 */
const isSingleTaskResult = (tool: string) =>
  and(
    isBuiltinResult(
      tool,
      ToolOutcomeSchema.enum.success,
      ToolOutcomeSchema.enum.tool_error,
    ),
    sql`${messages.content} -> 'args' -> 'description' is not null`,
  );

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
   * and times, only without the user's computers and the marks of tasks; returns how many were copied.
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
          content: COPIED_CONTENT.as('content'),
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
   * first one: the tail, the compaction entry itself and what follows it.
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

  /** Every entry with `seq` greater than `afterSeq`, in order. */
  after(taskId: string, afterSeq: number): Promise<MessageRow[]> {
    return this.db.client
      .select(ENTRY_COLUMNS)
      .from(messages)
      .where(
        and(eq(messages.conversationId, taskId), gt(messages.seq, afterSeq)),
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

  /** The entries of the conversation a feed may show: of any kind but `hiddenKinds`, without a procedure's results. */
  private shownEntries(taskId: string, hiddenKinds: readonly string[]) {
    return and(
      eq(messages.conversationId, taskId),
      notInArray(messages.kind, [...hiddenKinds]),
      or(sql`${messages.kind} <> 'tool_result'`, this.notProcedureResult()),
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
        and(this.shownEntries(taskId, hiddenKinds), gt(messages.seq, afterSeq)),
      )
      .orderBy(asc(messages.seq))
      .limit(limit);
  }

  /**
   * The last `limit` entries of any kind but `hiddenKinds` with `seq` less than `beforeSeq` (all of them without it),
   * newest first: a window read backwards by the primary key.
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
          this.shownEntries(taskId, hiddenKinds),
          beforeSeq === undefined ? undefined : lt(messages.seq, beforeSeq),
        ),
      )
      .orderBy(desc(messages.seq))
      .limit(limit);
  }

  /**
   * The successful `tool_result` entries of the named tools and the first `user_message` after each of them, in
   * order: what the record in focus and a test run's summary read instead of the whole history.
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

  /** Every entry, in order. */
  all(taskId: string): Promise<MessageRow[]> {
    return this.db.client
      .select(ENTRY_COLUMNS)
      .from(messages)
      .where(eq(messages.conversationId, taskId))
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

  /** The session's last `limit` messages, `task` or `user_message` entries, newest first. */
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

  /** The text of the last message the user wrote himself, not a task at its time; `undefined` — none. */
  async lastTypedText(taskId: string): Promise<string | undefined> {
    const [row] = await this.db.client
      .select({ text: sql<string>`${messageText(messages.content)}` })
      .from(messages)
      .where(
        and(
          eq(messages.conversationId, taskId),
          inArray(messages.kind, USER_MESSAGE_KINDS),
          sql`${messages.content} ->> 'trackerTaskId' is null`,
        ),
      )
      .orderBy(desc(messages.seq))
      .limit(1);

    return row?.text;
  }

  /** The last `limit` sources the tools of these sessions gave, newest first, each address once. */
  async lastSources(
    taskIds: readonly string[],
    limit: number,
  ): Promise<Pick<ToolSource, 'title' | 'url'>[]> {
    if (taskIds.length === 0) return [];

    const url = sql<string>`source.value ->> 'url'`;

    const found = this.db.client
      .selectDistinctOn([url], {
        url: url.as('url'),
        title: sql<string>`source.value ->> 'title'`.as('title'),
        createdAt: messages.createdAt,
        seq: messages.seq,
      })
      .from(messages)
      .innerJoin(
        sql`jsonb_array_elements(${messages.content} -> 'sources') as source(value)`,
        sql`true`,
      )
      .where(and(inArray(messages.conversationId, [...taskIds]), isResult))
      .orderBy(url, desc(messages.createdAt), desc(messages.seq))
      .as('found');

    return this.db.client
      .select({ title: found.title, url: found.url })
      .from(found)
      .orderBy(desc(found.createdAt), desc(found.seq))
      .limit(limit);
  }

  /**
   * The last answer with a text of each of these agents: its first `maxChars` characters, a cut one with an ellipsis
   * after them, or with `null` the whole text.
   */
  lastAnswers(
    taskIds: readonly string[],
    maxChars: number | null,
  ): Promise<{ taskId: string; text: string; createdAt: Date }[]> {
    if (taskIds.length === 0) return Promise.resolve([]);

    const text = messageText(messages.content);
    return this.db.client
      .selectDistinctOn([messages.conversationId], {
        taskId: messages.conversationId,
        text:
          maxChars === null
            ? sql<string>`${text}`
            : sql<string>`left(${text}, ${maxChars}::int) || case when length(${text}) > ${maxChars}::int then '…' else '' end`,
        createdAt: messages.createdAt,
      })
      .from(messages)
      .where(
        and(
          inArray(messages.conversationId, [...taskIds]),
          eq(messages.kind, 'model_answer'),
          sql`jsonb_array_length(${messages.content} -> 'toolCalls') = 0`,
          sql`${messages.content} -> 'parentCallId' is null`,
          sql`${text} <> ''`,
        ),
      )
      .orderBy(messages.conversationId, desc(messages.seq));
  }

  /**
   * The outline of a session: its user messages and the answers with text or
   * without calls, by `seq`, one range of the primary key. A row carries the start of the text and the names of
   * the attachments but the snapshots hidden from their owner; the content of the other entries is never read.
   */
  outline(taskId: string): Promise<EntryTextRow[]> {
    const text = messageText(messages.content);

    return this.entryTexts(sql`left(${text}, ${OUTLINE_TEXT_MAX_CHARS})`)
      .where(
        and(
          eq(messages.conversationId, taskId),
          inArray(messages.kind, OUTLINE_KINDS),
          sql`(${messages.kind} <> 'model_answer' or ((${text} <> '' or jsonb_array_length(${messages.content} -> 'toolCalls') = 0) and ${messages.content} -> 'parentCallId' is null))`,
        ),
      )
      .orderBy(asc(messages.seq));
  }

  /** Every entry of the session in order, without its texts; a platform message is of no turn and is left out. */
  turnEntries(taskId: string): Promise<TurnEntryRow[]> {
    const { content, kind } = messages;
    return this.db.client
      .select({
        seq: messages.seq,
        entry: sql<TurnEntryRow['entry']>`jsonb_build_object(
          'kind', ${kind},
          'content', jsonb_strip_nulls(jsonb_build_object(
            'toolCalls', jsonb_path_query_array(${content}, '$.toolCalls[*].callId'),
            'parentCallId', ${content} -> 'parentCallId',
            'event', ${content} -> 'event',
            'trackerTaskId', ${content} -> 'trackerTaskId',
            'activityId', ${content} -> 'activityId')))`,
      })
      .from(messages)
      .where(
        and(eq(messages.conversationId, taskId), ne(kind, 'platform_message')),
      )
      .orderBy(asc(messages.seq));
  }

  /** The whole texts of the session's entries `seqs`, in order, with the names of their attachments. */
  textsOf(taskId: string, seqs: readonly number[]): Promise<EntryTextRow[]> {
    if (seqs.length === 0) return Promise.resolve([]);

    return this.entryTexts(messageText(messages.content))
      .where(
        and(
          eq(messages.conversationId, taskId),
          inArray(messages.seq, [...seqs]),
        ),
      )
      .orderBy(asc(messages.seq));
  }

  /** Entries with `text` of each and the names of its attachments but the snapshots hidden from their owner. */
  private entryTexts(text: SQL) {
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
        text: sql<string>`${text}`,
        fileNames: attached.names,
        createdAt: messages.createdAt,
      })
      .from(messages)
      .innerJoinLateral(attached, sql`true`)
      .$dynamic();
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
   * Whether a call of the built-in tool made after the session's last message succeeded: read from the table, whatever
   * was compacted since. The place of a call put before the user is its card's, not that of the late result.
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
          inArray(messages.kind, USER_MESSAGE_KINDS),
        ),
      );

    const card = alias(messages, 'card');

    const cardSeq = this.db.client
      .select({ seq: min(card.seq) })
      .from(card)
      .where(
        and(
          eq(card.conversationId, messages.conversationId),
          eq(card.callId, messages.callId),
          eq(card.kind, 'tool_confirmation'),
        ),
      );

    const [row] = await this.db.client
      .select({ seq: messages.seq })
      .from(messages)
      .where(
        and(
          eq(messages.conversationId, taskId),
          isBuiltinResult(tool, ToolOutcomeSchema.enum.success),
          sql`coalesce((${cardSeq}), ${messages.seq}) > (${lastMessageSeq})`,
        ),
      )
      .limit(1);

    return row !== undefined;
  }

  /** When the last successful call of the built-in tool ended; `null` — there was none. */
  async lastSuccessAt(taskId: string, tool: string): Promise<Date | null> {
    const [row] = await this.db.client
      .select({ createdAt: messages.createdAt })
      .from(messages)
      .where(
        and(
          eq(messages.conversationId, taskId),
          isBuiltinResult(tool, ToolOutcomeSchema.enum.success),
        ),
      )
      .orderBy(desc(messages.seq))
      .limit(1);

    return row?.createdAt ?? null;
  }

  /**
   * Whether the session has a `model_answer` after its last compaction — its own `compaction` entry or the `compacted`
   * event of its CLI — or any one when it has none (the view's `compactable`).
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

  /**
   * The external changes and the runs of changing scripts the agents of every user sent, deleted conversations included,
   * last sent first, at most `limit` after `after`. Only a call that needs a consent has a decision, so a reading run and
   * a training's call are not among them. A copy in another history
   * is not one.
   */
  async sentChanges(
    after: SentChangePosition | undefined,
    limit: number,
  ): Promise<SentChangeRow[]> {
    const sent = alias(messages, 'sent');
    const decision = alias(messages, 'decision');
    const result = alias(messages, 'result');
    const entry = alias(messages, 'entry');
    const root = alias(runtimeTasks, 'root_task');

    const start =
      after === undefined
        ? sql`true`
        : sql`(${sent.createdAt}, ${sent.conversationId}, ${sent.seq}) < (timestamptz 'epoch' + ${after.sentMicros}::float8 * interval '1 microsecond', ${after.conversationId}::uuid, ${after.seq}::int)`;

    // The page is cut before the names and the outcomes are joined: they are read for its rows alone.
    const { rows } = await this.db.client.execute<SentChangeRow>(sql`
      with page as (
        select ${sent.createdAt} as sent_at, ${sent.conversationId} as conversation_id, ${sent.seq} as seq,
            ${sent.callId} as call_id, ${conversations.ownerId} as owner_id,
            ${conversations.agentVersionId} as agent_version_id, call.item,
            case when ${sent.content} ? 'args' then ${sent.content} -> 'args' else call.item -> 'args' end as args,
            ${decision.content} -> 'grant' as granted
          from ${messages} ${sent}
          join ${conversations} on ${conversations.id} = ${sent.conversationId}
          join ${messages} ${decision} on ${decision.conversationId} = ${sent.conversationId}
            and ${decision.callId} = ${sent.callId} and ${decision.kind} = 'tool_decision'
            and ${decision.content} @> '{"approved": true}'
          join lateral (
            select item from ${messages} ${entry}
              cross join lateral jsonb_array_elements(case ${entry.kind}
                when 'model_answer' then ${entry.content} -> 'toolCalls'
                else jsonb_build_array(${entry.content} -> 'call') end) item
              where ${entry.conversationId} = ${sent.conversationId} and ${entry.seq} < ${sent.seq}
                and ${entry.kind} in ('model_answer', 'procedure_operation') and item ->> 'callId' = ${sent.callId}
              order by ${entry.seq} desc limit 1
          ) call on true
          where ${sent.kind} = 'tool_sent'
            and (${conversations.parentId} is not null or ${sent.seq} > coalesce(${conversations.forkedThroughSeq}, 0))
            and (call.item ->> 'server' is not null or call.item ->> 'tool' = ${literal(RUN_CODE_TOOL)}
              or starts_with(call.item ->> 'tool', ${literal(SCRIPT_TOOL_PREFIX)}))
            and ${start}
          order by ${sent.createdAt} desc, ${sent.conversationId} desc, ${sent.seq} desc
          limit ${limit}
      )
      select (extract(epoch from page.sent_at) * 1000000)::float8 as "sentMicros",
          page.conversation_id as "conversationId", page.seq, page.call_id as "callId",
          page.item ->> 'tool' as tool, page.item ->> 'server' as server, page.args, page.granted as grant,
          ${result.content} ->> 'outcome' as outcome, ${result.content} ->> 'refusalReason' as "refusalReason",
          ${identityUsers.id} as "userId", ${identityUsers.name} as "userName", ${identityUsers.email} as "userEmail",
          ${root.taskId} as "rootId", ${root.type} as "rootType", ${agents.name} as agent
        from page
        left join ${messages} ${result} on ${result.conversationId} = page.conversation_id
          and ${result.callId} = page.call_id and ${result.kind} = 'tool_result'
        join ${identityUsers} on ${identityUsers.id} = page.owner_id
        join ${agentVersions} on ${agentVersions.id} = page.agent_version_id
        join ${agents} on ${agents.id} = ${agentVersions.agentId}
        join ${runtimeTasks} on ${runtimeTasks.taskId} = page.conversation_id
        join ${runtimeTasks} ${root} on ${root.taskId} = ${runtimeTasks.rootId}
        order by page.sent_at desc, page.conversation_id desc, page.seq desc`);

    return rows;
  }

  /**
   * Every record of the calls put before the user that have no result yet, in order, whatever was compacted since: a
   * call and its records share the `call_id`.
   */
  unansweredCards(taskId: string): Promise<MessageRow[]> {
    const card = alias(messages, 'card');
    const result = alias(messages, 'result');

    const callIds = this.db.client
      .select({ callId: card.callId })
      .from(card)
      .where(
        and(
          eq(card.conversationId, taskId),
          eq(card.kind, 'tool_confirmation'),
          notExists(
            this.db.client
              .select({ seq: result.seq })
              .from(result)
              .where(
                and(
                  eq(result.conversationId, taskId),
                  eq(result.callId, card.callId),
                  eq(result.kind, 'tool_result'),
                ),
              ),
          ),
        ),
      );

    return this.db.client
      .select(ENTRY_COLUMNS)
      .from(messages)
      .where(
        and(
          eq(messages.conversationId, taskId),
          inArray(messages.callId, callIds),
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
   * reason and whether an MCP server answered, with the size of their results.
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
        chars: sql<number>`coalesce(sum(length(coalesce(${toolResults.text}, ${messages.content} ->> 'text'))), 0)::int`,
      })
      .from(messages)
      .leftJoin(
        toolResults,
        and(
          eq(toolResults.conversationId, messages.conversationId),
          eq(toolResults.callId, messages.callId),
        ),
      )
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
   * The subagent task of the last single call of the tool to the named subagent, still at work or not;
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
