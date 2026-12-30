import { and, sql, type SQL } from 'drizzle-orm';
import { alias, type AnyPgColumn } from 'drizzle-orm/pg-core';

import {
  MatchPlaceSchema,
  START_AGENT_TOOL,
  START_DEEP_AGENT_TOOL,
  TASK_TOOL,
} from '@overture-os/contracts';

import type { Db } from '../db';
import {
  agents,
  agentVersions,
  conversations,
  messages,
  messageText,
  runtimeTasks,
  SEARCHED_MESSAGE_KINDS,
  toolResults,
  USER_MESSAGE_KINDS,
} from '../schema';
import {
  isOneOf,
  literal,
  SEARCH_CONFIG,
  searchedText,
  searchVector,
  storableText,
} from '../schema/helpers';

import { seenByOwner } from './seen-by-owner';
import { isStarredText } from './starred-text';

/** Position of a found place in the search order: its time in ms and its place key. */
export interface SearchPosition {
  readonly at: Date;
  readonly key: string;
}

export interface ConversationSearchInput {
  readonly ownerId: string;
  /** The text of the search field; parsed into words by Postgres, never spliced into SQL. */
  readonly query: string;
  /** The last place of the previous page; absent for the first page. */
  readonly after?: SearchPosition;
  /**
   * A word whose stem has at least 6 letters also matches by its stem without the last two letters
   * (a fleeting vowel: «зимородка» → `зимородк`, «зимородок» → `зимородок`, both start with `зимород`).
   */
  readonly loose: boolean;
  /** Only the places of archived conversations (history-organisation KD-3). */
  readonly archived: boolean;
  /**
   * Only the title of this root conversation and the entries of its root agent, not its subagents' (chat-elements
   * KD-6); compared as text, so an id that is no uuid finds nothing instead of failing.
   */
  readonly threadId?: string;
  /** Places of the page; one more row is read to tell whether a next page exists. */
  readonly limit: number;
}

/**
 * One found place. `at` is ISO with ms; `headline` is the fragment of `ts_headline` with the found words
 * between U+0001 and U+0002 (the whole title for `place: title`), `null` on the extra row past `limit`;
 * `continuesBefore`/`continuesAfter` — a letter or digit of the text lies before or after the fragment
 * (punctuation alone is not a continuation).
 */
export type ConversationSearchRow = {
  readonly key: string;
  readonly at: string;
  readonly place: string;
  readonly rootId: string;
  /** The root's title; `''` until one is written. */
  readonly rootTitle: string;
  /** When the root was archived, ISO with ms; `null` outside the archive. */
  readonly rootArchivedAt: string | null;
  /** The root's project; `null` outside projects. */
  readonly rootProjectId: string | null;
  readonly conversationId: string;
  /** The conversation of the place has a parent: a sub-agent's. */
  readonly subagent: boolean;
  /**
   * The agent of the conversation of the place as the agent screens name it: the team member of a subagent run,
   * otherwise the name of the library record it started on (`conversations.name` may hold a record id).
   */
  readonly name: string;
  readonly seq: number | null;
  readonly callId: string | null;
  readonly tool: string | null;
  readonly headline: string | null;
  readonly continuesBefore: boolean;
  readonly continuesAfter: boolean;
};

/** Position of a history row in its order: the starred group, its time in ms and its message key. */
export interface SentTextPosition {
  readonly starred: boolean;
  readonly at: Date;
  readonly key: string;
}

export interface SentTextInput {
  readonly ownerId: string;
  /** The search words; `undefined` — every sent text. Parsed by Postgres, never spliced into SQL. */
  readonly query?: string;
  /** Only the texts sent in this root conversation. */
  readonly threadId?: string;
  /** The last row of the previous page; absent for the first page. */
  readonly after?: SentTextPosition;
  /** As in {@link ConversationSearchInput.loose}. */
  readonly loose: boolean;
  /** Rows of the page; one more row is read to tell whether a next page exists. */
  readonly limit: number;
}

/**
 * One sent text (composer-context KD-5): its last message — `threadId`, `seq`, `at` (ISO with ms) — the title of
 * that conversation (`''` until one is written), whether the text is starred, and `headline` — the whole text with
 * the found words between U+0001 and U+0002, `null` without a query and on the extra row past `limit`.
 */
export type SentTextRow = {
  readonly key: string;
  readonly at: string;
  readonly starred: boolean;
  readonly text: string;
  readonly threadId: string;
  readonly seq: number;
  readonly threadTitle: string;
  readonly headline: string | null;
};

/** Start sel and stop sel of `ts_headline`: control characters, so a `<b>` of the text stays text. */
const MARKS = 'StartSel=\u0001, StopSel=\u0002';
/** The whole text with its found words marked: a title and a sent text. */
const WHOLE_TEXT_OPTIONS = `${MARKS}, HighlightAll=true`;
/** One fragment: the default cover can start inside a hyphenated word (`provider-adapter` from `adapter`). */
const TEXT_OPTIONS = `${MARKS}, MaxFragments=1`;

/** Results whose text is a sub-agent's report, found in its own conversation (KD-3). */
const START_TOOLS = [START_AGENT_TOOL, START_DEEP_AGENT_TOOL, TASK_TOOL];
const { title, message, tool_result: toolResult } = MatchPlaceSchema.enum;

const place = alias(conversations, 'place');
const root = alias(conversations, 'root');
const task = alias(runtimeTasks, 'task');
const entry = alias(messages, 'entry');
const record = alias(messages, 'record');
const result = alias(toolResults, 'result');

/** The shortest stem a loose query also matches by a shorter start. */
const LOOSE_MIN_LENGTH = 6;
const LOOSE_CUT = 2;

/** A lexeme as a prefix term of a tsquery, quoted so its text stays text. */
const prefixTerm = (lexeme: SQL): SQL =>
  sql`'''' || replace(replace(${lexeme}, '\\', '\\\\'), '''', '''''') || ''':*'`;

/** The term of one word of the query: strict — its stem as a prefix; loose — also its shortened stem. */
const wordTerm = (loose: boolean): SQL =>
  loose
    ? sql`case when length(lexeme) >= ${LOOSE_MIN_LENGTH}
        then '(' || ${prefixTerm(sql`lexeme`)} || ' | ' || ${prefixTerm(sql`left(lexeme, ${-LOOSE_CUT})`)} || ')'
        else ${prefixTerm(sql`lexeme`)} end`
    : prefixTerm(sql`lexeme`);

/** The tsquery of the query's words, as the CTE `words`; a query of stop words alone gives a null one. */
const wordsOf = (query: string, loose: boolean): SQL => sql`words as (
  select string_agg(${wordTerm(loose)}, ' & ')::tsquery as query
  from unnest(to_tsvector(${SEARCH_CONFIG}, ${storableText(query)}))
)`;

/** A scalar subquery: an init plan the planner takes as a constant of each index scan. */
const WORDS_QUERY = sql`(select words.query from words)`;

/** The time of a place in the search order: the cursor keeps ms. */
const atMs = (column: AnyPgColumn): SQL =>
  sql`date_trunc('milliseconds', ${column})`;

/**
 * Full text search over the user's live conversations (conversation-search KD-1 – KD-6): conversation
 * titles, history entries and stored tool results, each found by its own index expression.
 */
export class ConversationSearchRepository {
  constructor(private readonly db: Db) {}

  /**
   * The owner's found places after `after`, newest first, `limit + 1` rows; the fragment is built for the
   * first `limit` only. One query: a query without a searched word (only stop words) gives a null tsquery,
   * which matches nothing.
   */
  async search(
    input: ConversationSearchInput,
  ): Promise<ConversationSearchRow[]> {
    const result = await this.db.client.execute<ConversationSearchRow>(
      this.pageQuery(input),
    );
    return result.rows;
  }

  /**
   * `found` and `page` carry only the position and ids of a place; its text is read again for the page rows
   * alone (`entry_seq` names the history entry, `null` for a title or a stored result). `seq` is the entry of a
   * message or the `tool_result` entry of a result, a stored one too (live-feed KD-5).
   */
  private pageQuery(input: ConversationSearchInput): SQL {
    const query = WORDS_QUERY;
    const inThread =
      input.threadId === undefined
        ? sql``
        : sql`and ${place.id}::text = ${input.threadId} and ${place.parentId} is null`;
    const live = sql`${task.taskId} = ${place.id} and ${root.id} = ${task.rootId}
      and ${seenByOwner({ conversation: place, task, root }, input.ownerId)} ${inThread}`;
    /** A built-in start tool (an MCP tool of the same name has a server and is searched). */
    const notStartTool = (content: AnyPgColumn) =>
      sql`not ((${content} ->> 'server') is null and (${content} ->> 'tool') in (${sql.join(START_TOOLS.map(literal), sql`, `)}))`;
    const after = input.after
      ? sql`(found.at < ${input.after.at.toISOString()}::timestamptz
          or (found.at = ${input.after.at.toISOString()}::timestamptz and found.key collate "C" < ${input.after.key}))`
      : undefined;
    /** One condition on the root of the found place: it holds for the three kinds of places. */
    const archived = input.archived
      ? sql`exists (select 1 from ${conversations} ${root}
          where ${root.id} = found.root_id and ${root.archivedAt} is not null)`
      : undefined;
    const pageWhere = and(after, archived);
    return sql`
      with ${wordsOf(input.query, input.loose)},
      found as (
        select 't:' || ${place.id} as key, ${atMs(place.updatedAt)} as at, ${literal(title)} as place,
          ${place.id} as conversation_id, null::integer as seq, null::text as call_id, null::text as tool,
          null::integer as entry_seq, ${task.rootId} as root_id
        from ${conversations} ${place}, ${runtimeTasks} ${task}, ${conversations} ${root}
        where ${searchVector(place.title)} @@ ${query} and ${place.parentId} IS NULL and ${live}
        union all
        select case when ${entry.kind} = ${literal(toolResult)}
            then 'r:' || ${entry.conversationId} || ':' || ${entry.callId}
            else 'm:' || ${entry.conversationId} || ':' || lpad(${entry.seq}::text, 10, '0') end,
          ${atMs(entry.createdAt)},
          case when ${entry.kind} = ${literal(toolResult)} then ${literal(toolResult)} else ${literal(message)} end,
          ${entry.conversationId}, ${entry.seq},
          ${entry.callId}, ${entry.content} ->> 'tool', ${entry.seq}, ${task.rootId}
        from ${messages} ${entry}, ${conversations} ${place}, ${runtimeTasks} ${task},
          ${conversations} ${root}
        where ${searchVector(messageText(entry.content))} @@ ${query}
          and ${isOneOf(entry.kind, SEARCHED_MESSAGE_KINDS)}
          and ${place.id} = ${entry.conversationId} and ${live}
          and (${entry.kind} <> ${literal(toolResult)} or (${notStartTool(entry.content)} and not exists (
            select 1 from ${toolResults} ${result}
            where ${result.conversationId} = ${entry.conversationId} and ${result.callId} = ${entry.callId})))
        union all
        select 'r:' || ${result.conversationId} || ':' || ${result.callId}, ${atMs(result.createdAt)},
          ${literal(toolResult)}, ${result.conversationId}, ${record.seq}, ${result.callId}, ${record.content} ->> 'tool',
          null, ${task.rootId}
        from ${toolResults} ${result}, ${messages} ${record}, ${conversations} ${place},
          ${runtimeTasks} ${task}, ${conversations} ${root}
        where ${searchVector(result.text)} @@ ${query}
          and ${record.conversationId} = ${result.conversationId} and ${record.callId} = ${result.callId}
          and ${record.kind} = ${literal(toolResult)} and ${notStartTool(record.content)}
          and ${place.id} = ${result.conversationId} and ${live}
      ),
      page as (
        select found.*, row_number() over (order by found.at desc, found.key collate "C" desc) as n
        from found ${pageWhere === undefined ? sql`` : sql`where ${pageWhere}`}
        order by found.at desc, found.key collate "C" desc
        limit ${input.limit + 1}
      )
      select page.key, to_char(page.at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as at,
        page.place, page.root_id as "rootId", ${root.title} as "rootTitle",
        to_char(${root.archivedAt} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as "rootArchivedAt",
        ${root.projectId} as "rootProjectId",
        page.conversation_id as "conversationId", ${place.parentId} is not null as subagent,
        coalesce(${place.subagent}, ${agents.name}) as name,
        coalesce(procedure_parent.seq, page.seq) as seq, page.call_id as "callId", page.tool, fragment.headline,
        coalesce(fragment.found_at = 0
          or left(source.text, fragment.found_at - 1) ~ '[[:alnum:]]', false) as "continuesBefore",
        coalesce(fragment.found_at = 0
          or substr(source.text, fragment.found_at + length(fragment.plain)) ~ '[[:alnum:]]', false)
          as "continuesAfter"
      from page
      join ${conversations} ${place} on ${place.id} = page.conversation_id
      join ${conversations} ${root} on ${root.id} = page.root_id
      join ${agentVersions} on ${agentVersions.id} = ${place.agentVersionId}
      join ${agents} on ${agents.id} = ${agentVersions.agentId}
      left join ${messages} ${entry}
        on ${entry.conversationId} = page.conversation_id and ${entry.seq} = page.entry_seq
      left join ${toolResults} ${result} on page.entry_seq is null
        and ${result.conversationId} = page.conversation_id and ${result.callId} = page.call_id
      left join lateral (
        select answer.seq
        from ${messages} operation
        join ${messages} answer on answer.conversation_id = operation.conversation_id
          and answer.kind = 'model_answer'
          and answer.content -> 'toolCalls' @> jsonb_build_array(
            jsonb_build_object('callId', operation.content ->> 'procedureCallId'))
        where operation.conversation_id = page.conversation_id
          and operation.call_id = page.call_id and operation.kind = 'procedure_operation'
        limit 1
      ) procedure_parent on true
      cross join lateral (
        select case when page.place = ${literal(title)} then ${place.title}
          when page.entry_seq is not null then ${messageText(entry.content)}
          else ${result.text} end as text
      ) source
      cross join lateral (
        select headline, strpos(${searchedText(sql`source.text`)}, plain) as found_at, plain
        from (
          select headline, replace(replace(headline, chr(1), ''), chr(2), '') as plain
          from (
            select case when page.n <= ${input.limit} then ts_headline(${SEARCH_CONFIG}, ${searchedText(sql`source.text`)}, ${query},
              case when page.place = ${literal(title)} then ${WHOLE_TEXT_OPTIONS} else ${TEXT_OPTIONS} end) end as headline
          ) built
        ) stripped
      ) fragment
      order by page.at desc, page.key collate "C" desc`;
  }
  /**
   * The owner's sent texts after `after`, starred first, newest first within each group, `limit + 1` rows; the
   * headline is built for the first `limit` only (composer-context KD-5).
   */
  async prompts(input: SentTextInput): Promise<SentTextRow[]> {
    const result = await this.db.client.execute<SentTextRow>(
      this.promptsQuery(input),
    );
    return result.rows;
  }

  /**
   * `sent` — the owner's own messages at live roots: the match repeats the index expression and its kinds word for
   * word, so the planner proves the partial index; a schedule's message, an empty text and the start message of a
   * tracker task's conversation are left out, a forwarded tracker comment stays (DC-13). `latest` keeps the last
   * message of each text.
   */
  private promptsQuery(input: SentTextInput): SQL {
    const searched = input.query !== undefined;
    const words = searched
      ? sql`with ${wordsOf(input.query ?? '', input.loose)},`
      : sql`with`;
    const match = searched
      ? sql`${searchVector(messageText(entry.content))} @@ ${WORDS_QUERY} and`
      : sql``;
    const inThread =
      input.threadId === undefined
        ? sql``
        : sql`and ${place.id} = ${input.threadId}`;
    const after = input.after
      ? sql`where listed.starred < ${input.after.starred}
          or (listed.starred = ${input.after.starred} and (listed.at < ${input.after.at.toISOString()}::timestamptz
            or (listed.at = ${input.after.at.toISOString()}::timestamptz and listed.key collate "C" < ${input.after.key})))`
      : sql``;
    const headline = searched
      ? sql`case when page.n <= ${input.limit}
          then ts_headline(${SEARCH_CONFIG}, ${searchedText(sql`page.text`)}, ${WORDS_QUERY}, ${WHOLE_TEXT_OPTIONS}) end`
      : sql`null::text`;
    return sql`
      ${words}
      sent as (
        select ${entry.conversationId} || ':' || lpad(${entry.seq}::text, 10, '0') as key,
          ${atMs(entry.createdAt)} as at, ${entry.conversationId} as conversation_id, ${entry.seq} as seq,
          ${messageText(entry.content)} as text
        from ${messages} ${entry}, ${conversations} ${place}, ${runtimeTasks} ${task}
        where ${match}
          ${isOneOf(entry.kind, SEARCHED_MESSAGE_KINDS)}
          and ${isOneOf(entry.kind, USER_MESSAGE_KINDS)}
          and ${place.id} = ${entry.conversationId} and ${place.parentId} is null
          and ${task.taskId} = ${place.id} and ${seenByOwner({ conversation: place, task, root: place }, input.ownerId)}
          ${inThread}
          and ${messageText(entry.content)} <> ''
          and jsonb_typeof(${entry.content} -> 'schedule') is distinct from 'object'
          and not (${entry.kind} = ${literal('task')} and (${task.input} ->> 'trackerTask') is not null)
      ),
      latest as (
        select distinct on (sent.text) sent.* from sent
        order by sent.text, sent.at desc, sent.key collate "C" desc
      ),
      listed as (
        select latest.*, ${isStarredText(input.ownerId, sql`latest.text`)} as starred from latest
      ),
      page as (
        select listed.*,
          row_number() over (order by listed.starred desc, listed.at desc, listed.key collate "C" desc) as n
        from listed ${after}
        order by listed.starred desc, listed.at desc, listed.key collate "C" desc
        limit ${input.limit + 1}
      )
      select page.key, to_char(page.at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as at,
        page.starred, page.text, page.conversation_id as "threadId", page.seq,
        ${place.title} as "threadTitle", ${headline} as headline
      from page
      join ${conversations} ${place} on ${place.id} = page.conversation_id
      order by page.starred desc, page.at desc, page.key collate "C" desc`;
  }
}
