import {
  and,
  count,
  desc,
  eq,
  getTableColumns,
  gt,
  ilike,
  inArray,
  isNotNull,
  isNull,
  lte,
  ne,
  not,
  or,
  sql,
  type SQL,
} from 'drizzle-orm';
import { alias, type AnyPgColumn } from 'drizzle-orm/pg-core';
import {
  ASSISTANT_TASK_TYPE,
  CONVERSATION_TASK_TYPES,
  DEEP_AGENT_TASK_TYPE,
  HistoryEntryKindSchema,
  HistoryEventSchema,
  TaskStatusSchema,
  WaitReasonSchema,
  type ModelChoice,
  type NotificationLevel,
  type ToolPair,
} from '@overture-os/contracts';
import type { Db } from '../db';
import {
  agents,
  agentVersions,
  codeCalls,
  type ConversationCli,
  conversations,
  identityUsers,
  messages,
  runtimeTasks,
} from '../schema';
import { storableJson } from '../schema/helpers';
import { containsPattern } from './contains-pattern';
import { seesRootProject, seesTree } from './project-visibility';
import { seenByOwner } from './seen-by-owner';

/**
 * A conversation with its origin read through its version (data-model design-agents.md): the agent of the version, its kind and current name, the version's number, the agent's owner with
 * the owner's current name (`null` — a system agent) and the key of a default agent. Without the request start:
 * only `requestStart` reads it.
 */
export type ConversationRow = Omit<
  typeof conversations.$inferSelect,
  'requestStart'
> & {
  readonly agentId: string;
  readonly agentKind: string;
  readonly versionNumber: number;
  readonly agentName: string;
  readonly agentOwnerId: string | null;
  readonly agentOwnerName: string | null;
  readonly builtinKey: string | null;
};

/** What a new session is written with; a root (`parentId` null) also gets an empty title and its list time. */
export type NewConversationRow = Pick<
  typeof conversations.$inferInsert,
  | 'id'
  | 'parentId'
  | 'ownerId'
  | 'startCallId'
  | 'name'
  | 'description'
  | 'model'
  | 'reasoning'
  | 'agentVersionId'
  | 'subagent'
  | 'firstRun'
  | 'forkedThroughSeq'
  | 'projectId'
  | 'cli'
>;

/**
 * A window of run ends (daily-learning KD-6): after `after`, excluded — `null`, no lower bound — and not later than
 * `through`, included.
 */
export interface FinishedWindow {
  readonly after: Date | null;
  readonly through: Date;
}

/**
 * The columns of a root session's row its owner lists it by. `title` and `updatedAt` are set on every root
 * and only there; the service narrows them.
 */
export interface RootConversationRow {
  readonly rootId: string;
  readonly ownerId: string;
  readonly title: string | null;
  /** The owner set the title by hand (read-marks). */
  readonly titleSetByHand: boolean;
  readonly createdAt: Date;
  readonly updatedAt: Date | null;
  /** The type of the root's task. */
  readonly type: string;
  readonly forkedFromId: string | null;
  readonly forkedThroughSeq: number | null;
  /** The title of the fork's source; `null` when it was deleted or this is no fork. */
  readonly forkedFromTitle: string | null;
  /** The live forks of this conversation. */
  readonly forkCount: number;
  /** The last entry of the root's history the owner has seen. */
  readonly seenThroughSeq: number;
  /** The conversation's own notification level as stored; `null` — the owner's default. */
  readonly notificationLevel: string | null;
  /** When the root was pinned; `null` — not pinned (history-organisation KD-1). */
  readonly pinnedAt: Date | null;
  /** The owner's section of the root; `null` — none. */
  readonly sectionId: string | null;
  /** When the root was archived; `null` — not in the archive. */
  readonly archivedAt: Date | null;
  /** The root's project; `null` — outside projects. */
  readonly projectId: string | null;
  /** The CLI the conversation is with; `null` — with a model. */
  readonly executor: string | null;
}

/**
 * The place of a root in its owner's list (history-organisation KD-1): pinned now, in the section `sectionId`, or
 * neither — the dates groups.
 */
export interface RootPlace {
  readonly pinned: boolean;
  readonly sectionId: string | null;
}

/**
 * The facts of a root's tree its list state is read from (improvements design-server.md, «How the conversation
 * state works»): when the last unfinished question in the tree was created (`null` — none open), the root neither
 * finished nor waiting for a message, an unfinished agent task under it, the seq of the root's last answer without
 * calls and of its last `failed` event after the «seen through» mark (`null` — none) and that mark; with the times of that answer and of
 * that failure (attention-push KD-2).
 */
export interface ConversationStateFactsRow {
  readonly rootId: string;
  readonly rootAnswering: boolean;
  readonly agentsWorking: boolean;
  readonly lastAnswerSeq: number | null;
  readonly lastFailureSeq: number | null;
  readonly seenThroughSeq: number;
  readonly questionOpenedAt: Date | null;
  readonly lastAnswerAt: Date | null;
  readonly lastFailureAt: Date | null;
  /** The reason that failure was recorded with. */
  readonly lastFailureReason: string | null;
}

/**
 * The position of a root session in a list of the owner: the cursor of the next page. `at` — the time the list is
 * ordered by: the last change in the list, the archive time in the archive.
 */
export interface RootPosition {
  readonly at: Date;
  readonly rootId: string;
}

/** A page of a list of roots: strictly after `after`, at most `limit`; all of them without either. */
export interface RootsPage {
  readonly after?: RootPosition;
  readonly limit?: number;
}

/** Where a conversation or an agent of the owner's is and whether he may open it. */
export interface ConversationPlaceRow {
  readonly rootId: string;
  /** The root's title, empty while it has none; an agent's description. */
  readonly title: string;
  readonly isDeleted: boolean;
  /** Its project does not hide it from the owner. */
  readonly isSeen: boolean;
}

/** The latest run of one assignment of a conversation: a restart keeps the call that started the first run and its description. */
export interface LatestRunRow {
  readonly taskId: string;
  readonly description: string;
  readonly status: string;
  /** Why a `failed` run failed; `null` otherwise. */
  readonly failureReason: string | null;
  readonly createdAt: Date;
  readonly finishedAt: Date | null;
}

/** The fields of a session a step changes: the turn counter, the marks and the compaction driver. */
export interface SessionPatch {
  readonly turns?: number;
  readonly interrupted?: boolean;
  readonly closed?: boolean;
  readonly lastInputTokens?: number | null;
  readonly overflowed?: boolean;
  /** The start the conversation's requests repeat; `null` clears it. */
  readonly requestStart?: unknown;
  /** The version the conversation goes on with; only the assistant's turn start writes it. */
  readonly agentVersionId?: string;
  readonly forkedFromId?: string;
  readonly forkedThroughSeq?: number;
  readonly seenThroughSeq?: number;
  /** A fork's copy of its source's hand mark of the title (read-marks): a title typed by hand stays protected. */
  readonly titleSetByHand?: boolean;
  /**
   * The choice a turn's first step runs on (turn-context KD-2): written into `model` and `reasoning`; the saved
   * choice is cleared only while it is still this one, so a choice saved during the step waits for the next turn.
   */
  readonly adoptedChoice?: ModelChoice;
  /** The changed fields of a conversation with a CLI; the others stay. */
  readonly cli?: Partial<ConversationCli>;
}

/** Seq of the `task` entry: the first own entry of every session. */
const TASK_ENTRY_SEQ = 1;

/**
 * The list time is written truncated to milliseconds: the list cursor keeps it in ms, so the order of
 * the rows and the cursor's comparison read the same value.
 */
const NOW_MS = sql<Date>`date_trunc('milliseconds', now())`;

/**
 * A root's row: a conversation without a parent (data-model design-schema.md KD-1). The condition of
 * `conversations_owner_page_idx`, word for word, so the owner's list keeps its index.
 */
const isRoot = isNull(conversations.parentId);

/**
 * The conversation's task is not deleted: the one deletion mark lives on the tasks of the tree (KD-2), and a
 * query of conversations joins the task by id to read it.
 */
const isLive = isNull(runtimeTasks.deletedAt);

/** A root the owner sees in his lists, with its task joined. */
const listedRoot = (ownerId: string) =>
  and(
    isRoot,
    seenByOwner(
      { conversation: conversations, task: runtimeTasks, root: conversations },
      ownerId,
    ),
  );

/** A root the owner sees in «Chats», a project or the archive: any but his permanent conversation with the assistant. */
const placedRoot = (ownerId: string) =>
  and(listedRoot(ownerId), ne(runtimeTasks.type, ASSISTANT_TASK_TYPE));

/** The root `rootId` of the owner, unless its project is closed to him. */
const ownedRoot = (rootId: string, ownerId: string) =>
  and(
    eq(conversations.id, rootId),
    eq(conversations.ownerId, ownerId),
    isRoot,
    seesRootProject(conversations.projectId, ownerId),
  );

/**
 * A history entry that is an answer without calls: the main agent's answer on a root (read-marks KD-2). An answer of
 * a CLI's sub-agent is none.
 */
const ANSWER = [
  HistoryEntryKindSchema.enum.model_answer,
  sql`jsonb_array_length(entry.content -> 'toolCalls') = 0 and entry.content -> 'parentCallId' is null`,
] as const;

/**
 * A history entry that is a `failed` event the owner has not seen: the search stops at his «seen through» mark, so a
 * read history is not walked.
 */
const UNSEEN_FAILURE = [
  HistoryEntryKindSchema.enum.event,
  sql`entry.content ->> 'event' = ${HistoryEventSchema.enum.failed} and entry.seq > ${conversations.seenThroughSeq}`,
] as const;

/** The seq of the conversation's last answer without calls (read-marks KD-2); `null` — none. */
const lastAnswerSeq = sql<
  number | null
>`(select entry.seq from ${messages} entry where entry.conversation_id = ${conversations.id} and entry.kind = ${ANSWER[0]} and ${ANSWER[1]} order by entry.seq desc limit 1)`;

/** The live root `rootId` of the owner, as a condition an `UPDATE` can carry: the task is read by a subquery. */
const ownedLiveRoot = (rootId: string, ownerId: string) =>
  and(
    ownedRoot(rootId, ownerId),
    sql`exists (select 1 from ${runtimeTasks} where ${runtimeTasks.taskId} = ${conversations.id} and ${runtimeTasks.deletedAt} is null)`,
  );

/**
 * The columns of an adopted choice: `SET` reads the row as it was, so both conditions compare the saved choice
 * before the write.
 */
function adoptedColumns(choice: ModelChoice) {
  const unchanged = sql`(${conversations.nextModel} = ${choice.model} and ${conversations.nextReasoning} = ${choice.reasoning})`;
  return {
    model: choice.model,
    reasoning: choice.reasoning,
    nextModel: sql`case when ${unchanged} then null else ${conversations.nextModel} end`,
    nextReasoning: sql`case when ${unchanged} then null else ${conversations.nextReasoning} end`,
  };
}

const { requestStart: _requestStart, ...PLAIN_COLUMNS } =
  getTableColumns(conversations);

const CONVERSATION_COLUMNS = {
  ...PLAIN_COLUMNS,
  agentId: agents.id,
  agentKind: agents.kind,
  versionNumber: agentVersions.number,
  agentName: agents.name,
  agentOwnerId: agents.ownerId,
  agentOwnerName: identityUsers.name,
  builtinKey: agents.builtinKey,
};

const { completed, failed, queued, running, waiting } = TaskStatusSchema.enum;

/** A fork's source and its task, joined only while the source is not deleted. */
const source = alias(conversations, 'source');
const sourceTask = alias(runtimeTasks, 'source_task');

const ROOT_COLUMNS = {
  rootId: conversations.id,
  ownerId: conversations.ownerId,
  title: conversations.title,
  titleSetByHand: conversations.titleSetByHand,
  createdAt: conversations.createdAt,
  updatedAt: conversations.updatedAt,
  type: runtimeTasks.type,
  forkedFromId: conversations.forkedFromId,
  forkedThroughSeq: conversations.forkedThroughSeq,
  forkedFromTitle: source.title,
  forkCount: sql<number>`(select count(*)::int from ${conversations} fork
    join ${runtimeTasks} fork_task on fork_task.task_id = fork.id
    where fork.forked_from_id = ${conversations.id} and fork_task.deleted_at is null)`,
  seenThroughSeq: conversations.seenThroughSeq,
  notificationLevel: conversations.notificationLevel,
  pinnedAt: conversations.pinnedAt,
  sectionId: conversations.sectionId,
  archivedAt: conversations.archivedAt,
  projectId: conversations.projectId,
  executor: sql<
    string | null
  >`case when ${conversations.cli} is not null then ${conversations.model} end`,
};

/**
 * A root in the dates groups of its owner's list: neither pinned, nor in a section, nor archived (history-organisation
 * KD-3). Only the list's queries carry it, never the shared read of roots.
 */
const inDates = and(
  isNull(conversations.pinnedAt),
  isNull(conversations.sectionId),
  isNull(conversations.archivedAt),
);

/** A root with a place outside the archive: pinned or in a section. */
const placedOutsideArchive = and(
  isNull(conversations.archivedAt),
  or(isNotNull(conversations.pinnedAt), isNotNull(conversations.sectionId)),
);

/** The parent task of a past task's run. */
const pastParent = alias(runtimeTasks, 'parent');
/** The root conversation of a past task's tree. */
const pastRoot = alias(conversations, 'past_root');

/**
 * A past task of `pastTasks`, with `pastParent` joined: a `deep_agent` task directly under a user's
 * conversation, ended with an answer or an error, not deleted.
 */
const isPastTask = and(
  eq(runtimeTasks.type, DEEP_AGENT_TASK_TYPE),
  inArray(pastParent.type, [...CONVERSATION_TASK_TYPES]),
  inArray(runtimeTasks.status, [completed, failed]),
  isLive,
);

/** The runs that ended after `after` (none — no lower bound) and not later than `through` (daily-learning KD-6). */
const finishedIn = ({ after, through }: FinishedWindow) =>
  and(
    after === null ? undefined : gt(runtimeTasks.finishedAt, after),
    lte(runtimeTasks.finishedAt, through),
  );

const UNFINISHED = sql`(${sql.join(
  [queued, running, waiting].map((status) => sql`${status}`),
  sql`, `,
)})`;

/**
 * Drizzle queries of `conversations`: one row per agent, keyed by its runtime task. No method opens a transaction.
 */
export class ConversationsRepository {
  constructor(private readonly db: Db) {}

  /** Whether the owner has a conversation on a version of the agent other than `taskId`. */
  async ranBefore(
    ownerId: string,
    agentId: string,
    taskId: string,
  ): Promise<boolean> {
    const [row] = await this.db.client
      .select({ sessions: count() })
      .from(conversations)
      .innerJoin(
        agentVersions,
        eq(agentVersions.id, conversations.agentVersionId),
      )
      .where(
        and(
          eq(conversations.ownerId, ownerId),
          eq(agentVersions.agentId, agentId),
          ne(conversations.id, taskId),
        ),
      );
    return (row?.sessions ?? 0) > 0;
  }

  /**
   * Inserts the session and its `task` entry with `seq` 1 unless the session exists: both the
   * starter and the agent's first step call it, and `ON CONFLICT DO NOTHING` keeps their race safe.
   * A root session starts with an empty title and its list time. The `task` entry is written now, or at
   * `taskEntryAt` — the time of an imported conversation's first entry (history-organisation KD-6).
   */
  async create(
    session: NewConversationRow,
    taskEntry: unknown,
    taskEntryAt?: Date,
  ): Promise<void> {
    const created = await this.db.client
      .insert(conversations)
      .values({
        ...session,
        ...(session.parentId === null ? { title: '', updatedAt: NOW_MS } : {}),
      })
      .onConflictDoNothing({ target: conversations.id })
      .returning({ id: conversations.id });
    if (created.length === 0) return;
    await this.db.client.insert(messages).values({
      conversationId: session.id,
      seq: TASK_ENTRY_SEQ,
      kind: 'task',
      content: taskEntry,
      ...(taskEntryAt === undefined ? {} : { createdAt: taskEntryAt }),
    });
  }

  /** The session row of the agent with its origin; `undefined` when it has none yet. */
  async find(taskId: string): Promise<ConversationRow | undefined> {
    const [row] = await this.withOrigin(eq(conversations.id, taskId));
    return row;
  }

  /** The start the conversation's requests repeat, as stored; `null` while there is none. */
  async requestStart(taskId: string): Promise<unknown> {
    const [row] = await this.db.client
      .select({ requestStart: conversations.requestStart })
      .from(conversations)
      .where(eq(conversations.id, taskId));
    return row?.requestStart ?? null;
  }

  /** The session rows of the given agents with their origins; an agent without a session is absent. */
  async findMany(taskIds: readonly string[]): Promise<ConversationRow[]> {
    if (taskIds.length === 0) return [];
    return this.withOrigin(inArray(conversations.id, [...taskIds]));
  }

  /**
   * How many runs of each agent the owner started, through the versions of their conversations, for the
   * order of the chat listing (KD-4): only runs of the agent itself — a subagent runs on its deep agent's
   * version and a fork on its source's, so neither counts — and never a root session, which the user
   * starts by writing.
   */
  recordCounts(
    ownerId: string,
  ): Promise<{ recordId: string; sessions: number }[]> {
    return this.db.client
      .select({ recordId: agentVersions.agentId, sessions: count() })
      .from(conversations)
      .innerJoin(
        agentVersions,
        eq(agentVersions.id, conversations.agentVersionId),
      )
      .where(
        and(
          eq(conversations.ownerId, ownerId),
          isNotNull(conversations.parentId),
          isNull(conversations.subagent),
          isNull(conversations.forkedThroughSeq),
        ),
      )
      .groupBy(agentVersions.agentId);
  }

  /** Writes the given fields of the session; an empty patch writes nothing. */
  async update(taskId: string, patch: SessionPatch): Promise<void> {
    if (Object.values(patch).every((value) => value === undefined)) return;
    const { adoptedChoice, cli, ...columns } = patch;
    await this.db.client
      .update(conversations)
      .set({
        ...columns,
        ...(adoptedChoice === undefined ? {} : adoptedColumns(adoptedChoice)),
        ...(cli === undefined
          ? {}
          : {
              cli: sql`${conversations.cli} || ${storableJson(cli)}::jsonb`,
            }),
      })
      .where(eq(conversations.id, taskId));
  }

  /**
   * Saves the owner's choice for the next turn of his live root (turn-context KD-2); `false` for a missing, deleted or
   * another owner's root, and nothing is written then.
   */
  async setNextChoice(
    rootId: string,
    ownerId: string,
    choice: ModelChoice,
  ): Promise<boolean> {
    const rows = await this.db.client
      .update(conversations)
      .set({ nextModel: choice.model, nextReasoning: choice.reasoning })
      .where(ownedLiveRoot(rootId, ownerId))
      .returning({ id: conversations.id });
    return rows.length > 0;
  }

  /**
   * The owner's root session; another owner's, a deleted one, one of a project closed to him and a session that is not
   * a root are as absent as a missing one.
   */
  async root(
    rootId: string,
    ownerId: string,
  ): Promise<RootConversationRow | undefined> {
    const [row] = await this.selectRoots().where(
      and(ownedRoot(rootId, ownerId), isLive),
    );
    return row;
  }

  /** The reader's own conversations among these, deleted or not, whose project he does not see. */
  async closedRoots(
    ids: readonly string[],
    readerId: string,
  ): Promise<string[]> {
    const rows = await this.db.client
      .select({ id: conversations.id })
      .from(conversations)
      .where(
        and(
          inArray(conversations.id, [...ids]),
          eq(conversations.ownerId, readerId),
          not(seesRootProject(conversations.projectId, readerId)),
        ),
      );
    return rows.map((row) => row.id);
  }

  /** The owner's live forks of the conversation, newest first. */
  forks(sourceId: string, ownerId: string): Promise<RootConversationRow[]> {
    return this.selectRoots()
      .where(
        and(
          eq(conversations.forkedFromId, sourceId),
          eq(conversations.ownerId, ownerId),
          isRoot,
          isLive,
          seesRootProject(conversations.projectId, ownerId),
        ),
      )
      .orderBy(desc(conversations.createdAt), desc(conversations.id));
  }

  /**
   * The owner of a live root session, whoever it is; `undefined` when `rootId` names no live root session or its
   * project is closed to the owner.
   */
  async rootOwner(rootId: string): Promise<string | undefined> {
    const [row] = await this.db.client
      .select({ ownerId: conversations.ownerId })
      .from(conversations)
      .innerJoin(runtimeTasks, eq(runtimeTasks.taskId, conversations.id))
      .where(
        and(
          eq(conversations.id, rootId),
          isRoot,
          isLive,
          seesRootProject(conversations.projectId, conversations.ownerId),
        ),
      );
    return row?.ownerId;
  }

  /**
   * The owner's root sessions, last changed first (`updated_at DESC, id DESC`, the order of
   * `conversations_owner_page_idx`): strictly after `after`, at most `limit`; all of them without either. With
   * `named`, only those whose title contains its fragment, case aside; the assistant's conversation has no title and is
   * found by `assistantName`. Each row finds its task by primary key and a deleted one is dropped.
   */
  roots(
    ownerId: string,
    page: RootsPage & {
      readonly named?: {
        readonly fragment: string;
        readonly assistantName: string;
      };
    } = {},
  ): Promise<RootConversationRow[]> {
    return this.rootsPage(
      and(
        listedRoot(ownerId),
        page.named === undefined
          ? undefined
          : ilike(
              sql`case when ${runtimeTasks.type} = ${ASSISTANT_TASK_TYPE} then ${page.named.assistantName}::text else ${conversations.title} end`,
              containsPattern(page.named.fragment),
            ),
      ),
      page,
    );
  }

  /**
   * A page of the dates groups of the owner's list (history-organisation KD-3): {@link roots} without the pinned,
   * sectioned and archived roots and the assistant's, through the same index and cursor.
   */
  datePage(ownerId: string, page: RootsPage): Promise<RootConversationRow[]> {
    return this.rootsPage(and(placedRoot(ownerId), inDates), page);
  }

  /**
   * A page of the owner's archive (history-organisation KD-3): the live archived roots, last archived first
   * (`archived_at DESC, id DESC`), with the cursor of the list over the archive time.
   */
  archivePage(
    ownerId: string,
    page: RootsPage,
  ): Promise<RootConversationRow[]> {
    return this.rootsPage(
      and(placedRoot(ownerId), isNotNull(conversations.archivedAt)),
      page,
      conversations.archivedAt,
    );
  }

  /**
   * Every live root of the owner outside the archive that is pinned or in a section: the pinned first, last pinned
   * first, then the sectioned, last changed first.
   */
  placedRoots(ownerId: string): Promise<RootConversationRow[]> {
    return this.selectRoots()
      .where(and(placedRoot(ownerId), placedOutsideArchive))
      .orderBy(
        sql`${conversations.pinnedAt} desc nulls last`,
        desc(conversations.updatedAt),
        desc(conversations.id),
      );
  }

  /** The owner's roots of the project outside the archive, last changed first. */
  projectRoots(
    projectId: string,
    ownerId: string,
  ): Promise<RootConversationRow[]> {
    return this.rootsPage(
      and(
        placedRoot(ownerId),
        eq(conversations.projectId, projectId),
        isNull(conversations.archivedAt),
      ),
    );
  }

  /** The pairs allowed to the root's conversation (`granted_tools`); empty for a missing root. */
  async grantedTools(rootId: string): Promise<ToolPair[]> {
    const [row] = await this.db.client
      .select({ grantedTools: conversations.grantedTools })
      .from(conversations)
      .where(and(eq(conversations.id, rootId), isRoot));
    return row?.grantedTools ?? [];
  }

  /** Whether the assistant follows the root's conversation; `false` for a missing root. */
  async followedByAssistant(rootId: string): Promise<boolean> {
    const [row] = await this.db.client
      .select({ followed: conversations.followedByAssistant })
      .from(conversations)
      .where(and(eq(conversations.id, rootId), isRoot));
    return row?.followed ?? false;
  }

  /** Sets or clears the root's mark that the assistant follows it; `false` when it already stood so. */
  async setFollowedByAssistant(
    rootId: string,
    followed: boolean,
  ): Promise<boolean> {
    const rows = await this.db.client
      .update(conversations)
      .set({ followedByAssistant: followed })
      .where(
        and(
          eq(conversations.id, rootId),
          isRoot,
          ne(conversations.followedByAssistant, followed),
        ),
      )
      .returning({ id: conversations.id });
    return rows.length > 0;
  }

  /** Adds the pair to the end of the root's `granted_tools` in one `UPDATE`; `false` when it is already there. */
  async grantTool(rootId: string, pair: ToolPair): Promise<boolean> {
    const added = storableJson([{ server: pair.server, tool: pair.tool }]);
    const rows = await this.db.client
      .update(conversations)
      .set({
        grantedTools: sql`${conversations.grantedTools} || ${added}::jsonb`,
      })
      .where(
        and(
          eq(conversations.id, rootId),
          isRoot,
          sql`not (${conversations.grantedTools} @> ${added}::jsonb)`,
        ),
      )
      .returning({ id: conversations.id });
    return rows.length > 0;
  }

  /**
   * Takes the pair out of the root's `granted_tools` in one `UPDATE`, the others keep their order; `false` when it is
   * not there.
   */
  async revokeTool(rootId: string, pair: ToolPair): Promise<boolean> {
    const revoked = storableJson({ server: pair.server, tool: pair.tool });
    const rows = await this.db.client
      .update(conversations)
      .set({
        grantedTools: sql`(select coalesce(jsonb_agg(granted.pair order by granted.place), '[]'::jsonb) from jsonb_array_elements(${conversations.grantedTools}) with ordinality as granted(pair, place) where granted.pair <> ${revoked}::jsonb)`,
      })
      .where(
        and(
          eq(conversations.id, rootId),
          isRoot,
          sql`${conversations.grantedTools} @> jsonb_build_array(${revoked}::jsonb)`,
        ),
      )
      .returning({ id: conversations.id });
    return rows.length > 0;
  }

  /**
   * {@link ConversationStateFactsRow} of the given roots in one query; `questionType` is the task type of a question
   * to a human. Each fact reads the tree by `runtime_tasks_root_idx` and the history backwards by its key, the failure
   * only down to the «seen through» mark.
   */
  async stateFacts(
    rootIds: readonly string[],
    questionType: string,
  ): Promise<ConversationStateFactsRow[]> {
    if (rootIds.length === 0) return [];
    const answer = this.lastEntry(...ANSWER).as('answer');
    const failure = this.lastEntry(...UNSEEN_FAILURE).as('failure');
    return this.db.client
      .select({
        rootId: conversations.id,
        rootAnswering: sql<boolean>`(${runtimeTasks.status} in ${UNFINISHED} and ${runtimeTasks.waitReason} is distinct from ${WaitReasonSchema.enum.messages})`,
        agentsWorking: sql<boolean>`exists (select 1 from ${runtimeTasks} agent where agent.root_id = ${conversations.id} and agent.task_id <> ${conversations.id} and agent.type <> ${questionType} and agent.status in ${UNFINISHED})`,
        lastAnswerSeq: answer.seq,
        lastFailureSeq: failure.seq,
        seenThroughSeq: conversations.seenThroughSeq,
        questionOpenedAt:
          sql<Date | null>`(select max(question.created_at) from ${runtimeTasks} question where question.root_id = ${conversations.id} and question.type = ${questionType} and question.status in ${UNFINISHED})`.mapWith(
            runtimeTasks.createdAt,
          ),
        lastAnswerAt: answer.createdAt,
        lastFailureAt: failure.createdAt,
        lastFailureReason: sql<string | null>`${failure.content} ->> 'reason'`,
      })
      .from(conversations)
      .innerJoin(runtimeTasks, eq(runtimeTasks.taskId, conversations.id))
      .leftJoinLateral(answer, sql`true`)
      .leftJoinLateral(failure, sql`true`)
      .where(and(inArray(conversations.id, [...rootIds]), isRoot));
  }

  /** The place of the owner's conversation or agent `taskId`, deleted ones too; `undefined` — he has none with this id. */
  async place(
    taskId: string,
    ownerId: string,
  ): Promise<ConversationPlaceRow | undefined> {
    const [row] = await this.db.client
      .select({
        rootId: runtimeTasks.rootId,
        title: sql<string>`coalesce(${conversations.title}, ${conversations.description})`,
        isDeleted: sql<boolean>`(${runtimeTasks.deletedAt} is not null)`,
        isSeen: seesTree(runtimeTasks.rootId, ownerId),
      })
      .from(conversations)
      .innerJoin(runtimeTasks, eq(runtimeTasks.taskId, conversations.id))
      .where(
        and(eq(conversations.id, taskId), eq(conversations.ownerId, ownerId)),
      );
    return row;
  }

  /**
   * The latest run of every agent the owner's conversation started itself, one per starting call and description: a call
   * with a list starts an agent for each item. No result is read.
   */
  latestRuns(parentId: string, ownerId: string): Promise<LatestRunRow[]> {
    return this.db.client
      .selectDistinctOn(
        [conversations.startCallId, conversations.description],
        {
          taskId: conversations.id,
          description: conversations.description,
          status: runtimeTasks.status,
          failureReason: sql<
            string | null
          >`${runtimeTasks.failure} ->> 'reason'`,
          createdAt: runtimeTasks.createdAt,
          finishedAt: runtimeTasks.finishedAt,
        },
      )
      .from(conversations)
      .innerJoin(runtimeTasks, eq(runtimeTasks.taskId, conversations.id))
      .where(
        and(
          eq(conversations.parentId, parentId),
          eq(conversations.ownerId, ownerId),
          isLive,
        ),
      )
      .orderBy(
        conversations.startCallId,
        conversations.description,
        desc(runtimeTasks.createdSeq),
      );
  }

  /**
   * Raises the owner's live root's «seen through» mark to `throughSeq`, cut to the root's last entry, or without it to
   * the last entry (read-marks KD-1); the mark never goes down. `false` for a missing or another owner's root.
   */
  async markSeen(
    rootId: string,
    ownerId: string,
    throughSeq: number | undefined,
  ): Promise<boolean> {
    const lastEntry = sql`(select coalesce(max(entry.seq), 0) from ${messages} entry where entry.conversation_id = ${conversations.id})`;
    const target =
      throughSeq === undefined
        ? lastEntry
        : sql`least(${throughSeq}::int, ${lastEntry})`;
    const rows = await this.db.client
      .update(conversations)
      .set({
        seenThroughSeq: sql`greatest(${conversations.seenThroughSeq}, ${target})`,
      })
      .where(ownedLiveRoot(rootId, ownerId))
      .returning({ id: conversations.id });
    return rows.length > 0;
  }

  /**
   * Lowers the owner's live root's «seen through» mark to just before the main agent's last answer (read-marks KD-2);
   * the mark never goes up, and a root without such an answer keeps it. `false` for a missing or another owner's root.
   */
  async markUnread(rootId: string, ownerId: string): Promise<boolean> {
    const rows = await this.db.client
      .update(conversations)
      .set({
        seenThroughSeq: sql`least(${conversations.seenThroughSeq}, coalesce(${lastAnswerSeq} - 1, ${conversations.seenThroughSeq}))`,
      })
      .where(ownedLiveRoot(rootId, ownerId))
      .returning({ id: conversations.id });
    return rows.length > 0;
  }

  /**
   * Writes the owner's live root's own notification level (`null` — the owner's default); `false` for a missing,
   * deleted or another owner's root, and nothing is written then.
   */
  async setNotificationLevel(
    rootId: string,
    ownerId: string,
    level: NotificationLevel | null,
  ): Promise<boolean> {
    const rows = await this.db.client
      .update(conversations)
      .set({ notificationLevel: level })
      .where(ownedLiveRoot(rootId, ownerId))
      .returning({ id: conversations.id });
    return rows.length > 0;
  }

  /**
   * Puts the owner's live root in its place (history-organisation KD-1): pinned now and out of its section, in the
   * section, or in the dates groups; the archive mark stays. `false` for a missing, deleted or another owner's root.
   */
  async setPlace(
    rootId: string,
    ownerId: string,
    place: RootPlace,
  ): Promise<boolean> {
    const rows = await this.db.client
      .update(conversations)
      .set({
        pinnedAt: place.pinned ? NOW_MS : null,
        sectionId: place.sectionId,
      })
      .where(ownedLiveRoot(rootId, ownerId))
      .returning({ id: conversations.id });
    return rows.length > 0;
  }

  /**
   * Archives the owner's live root now or takes it out of the archive; the place stays. `false` for a missing,
   * deleted or another owner's root.
   */
  async setArchived(
    rootId: string,
    ownerId: string,
    archived: boolean,
  ): Promise<boolean> {
    const rows = await this.db.client
      .update(conversations)
      .set({ archivedAt: archived ? NOW_MS : null })
      .where(ownedLiveRoot(rootId, ownerId))
      .returning({ id: conversations.id });
    return rows.length > 0;
  }

  /** `updated_at = now()`: the owner's root session moves to the top of the list. */
  async touchRoot(rootId: string, ownerId: string): Promise<void> {
    await this.db.client
      .update(conversations)
      .set({ updatedAt: NOW_MS })
      .where(ownedLiveRoot(rootId, ownerId));
  }

  /**
   * Sets the owner's title by hand and moves the root session up; `false` for a missing or another owner's one.
   */
  async renameRoot(
    rootId: string,
    ownerId: string,
    title: string,
  ): Promise<boolean> {
    const rows = await this.db.client
      .update(conversations)
      .set({ title, titleSetByHand: true, updatedAt: NOW_MS })
      .where(ownedLiveRoot(rootId, ownerId))
      .returning({ id: conversations.id });
    return rows.length > 0;
  }

  /**
   * Replaces the title with a generated one and moves the root session up (read-marks KD-5), unless the owner set it
   * by hand; `false` then, and for a missing or another owner's root.
   */
  async retitleRoot(
    rootId: string,
    ownerId: string,
    title: string,
  ): Promise<boolean> {
    const rows = await this.db.client
      .update(conversations)
      .set({ title, updatedAt: NOW_MS })
      .where(
        and(
          ownedLiveRoot(rootId, ownerId),
          eq(conversations.titleSetByHand, false),
        ),
      )
      .returning({ id: conversations.id });
    return rows.length > 0;
  }

  /** Writes a generated title only into an empty one; `true` when it was written. */
  async titleRootIfEmpty(
    rootId: string,
    ownerId: string,
    title: string,
  ): Promise<boolean> {
    const rows = await this.db.client
      .update(conversations)
      .set({ title })
      .where(and(ownedLiveRoot(rootId, ownerId), eq(conversations.title, '')))
      .returning({ id: conversations.id });
    return rows.length > 0;
  }

  /**
   * The past tasks of an agent, newest first, with their chat and status (self-learning design-training.md, KD-2): the conversations of
   * `deep_agent` tasks on the agent's versions directly under a user's conversation, ended with an answer
   * or an error, not deleted. A training's and a replay's conversations are never among them: their root is another
   * one; nor is a task of a project `viewerId` does not see — who trains the agent, or whose runs a nightly review reads. At most `limit`; with
   * `conversationId`, only that conversation when it is one; with `ownerId`, only that user's runs; with
   * `finished`, only the runs that ended in that window (daily-learning KD-6).
   */
  pastTasks(
    agentId: string,
    options: {
      readonly viewerId: string;
      readonly limit: number;
      readonly conversationId?: string;
      readonly ownerId?: string;
      readonly finished?: FinishedWindow;
    },
  ): Promise<{ id: string; parentId: string | null; status: string }[]> {
    return this.db.client
      .select({
        id: conversations.id,
        parentId: conversations.parentId,
        status: runtimeTasks.status,
      })
      .from(conversations)
      .innerJoin(
        agentVersions,
        eq(agentVersions.id, conversations.agentVersionId),
      )
      .innerJoin(runtimeTasks, eq(runtimeTasks.taskId, conversations.id))
      .innerJoin(pastParent, eq(pastParent.taskId, runtimeTasks.parentId))
      .innerJoin(pastRoot, eq(pastRoot.id, runtimeTasks.rootId))
      .where(
        and(
          eq(agentVersions.agentId, agentId),
          isPastTask,
          seesRootProject(pastRoot.projectId, options.viewerId),
          options.conversationId === undefined
            ? undefined
            : eq(conversations.id, options.conversationId),
          options.ownerId === undefined
            ? undefined
            : eq(conversations.ownerId, options.ownerId),
          options.finished === undefined
            ? undefined
            : finishedIn(options.finished),
        ),
      )
      .orderBy(desc(runtimeTasks.createdSeq))
      .limit(options.limit);
  }

  /**
   * The pairs of the nightly review (daily-learning KD-6): an agent not deleted whose active version is a deep agent
   * with self-learning on, and a user with past tasks of the agent that ended in the window, by the rule of
   * `pastTasks` — of a personal record only its owner, never its holders (design-library KD-10); a system record
   * and a record of a plugin pair with every such user.
   */
  reviewPairs(
    finished: FinishedWindow,
  ): Promise<{ agentId: string; ownerId: string }[]> {
    const active = alias(agentVersions, 'active');
    return this.db.client
      .selectDistinct({
        agentId: agentVersions.agentId,
        ownerId: conversations.ownerId,
      })
      .from(conversations)
      .innerJoin(
        agentVersions,
        eq(agentVersions.id, conversations.agentVersionId),
      )
      .innerJoin(agents, eq(agents.id, agentVersions.agentId))
      .innerJoin(active, eq(active.id, agents.activeVersionId))
      .innerJoin(runtimeTasks, eq(runtimeTasks.taskId, conversations.id))
      .innerJoin(pastParent, eq(pastParent.taskId, runtimeTasks.parentId))
      .innerJoin(pastRoot, eq(pastRoot.id, runtimeTasks.rootId))
      .where(
        and(
          isNull(agents.deletedAt),
          eq(agents.kind, 'deep_agent'),
          sql`${active.content} @> '{"selfLearning": true}'::jsonb`,
          or(
            isNull(agents.ownerId),
            isNotNull(agents.pluginId),
            eq(agents.ownerId, conversations.ownerId),
          ),
          isPastTask,
          seesRootProject(pastRoot.projectId, conversations.ownerId),
          finishedIn(finished),
        ),
      );
  }

  /**
   * The MCP tools each run called, with the subtree of its subagents: the calls of its model answers and the
   * calls its code made (`code_calls`), one row per run, server and tool.
   */
  async serversCalled(
    runIds: readonly string[],
  ): Promise<{ runId: string; server: string; tool: string }[]> {
    if (runIds.length === 0) return [];
    const ids = sql.join(
      runIds.map((id) => sql`${id}::uuid`),
      sql`, `,
    );
    const result = await this.db.client.execute<{
      runId: string;
      server: string;
      tool: string;
    }>(sql`
      with recursive tree (task_id, run_id) as (
        select task_id, task_id from ${runtimeTasks} where task_id in (${ids})
        union all
        select child.task_id, tree.run_id
        from ${runtimeTasks} child join tree on child.parent_id = tree.task_id
      )
      select distinct tree.run_id as "runId", called.server, called.tool
      from tree
      join lateral (
        select answer_call->>'server' as server, answer_call->>'tool' as tool
        from ${messages} answer, jsonb_array_elements(answer.content->'toolCalls') answer_call
        where answer.conversation_id = tree.task_id and answer.kind = 'model_answer'
        union all
        select code_call.server, code_call.tool
        from ${codeCalls} code_call
        where code_call.conversation_id = tree.task_id
      ) called on called.server is not null`);
    return result.rows;
  }

  /**
   * Root rows meeting `where`, newest `time` first (`time DESC, id DESC`; by `updated_at` the order of
   * `conversations_owner_page_idx`): strictly after `after`, at most `limit`; all of them without either.
   */
  private rootsPage(
    where: SQL | undefined,
    { after, limit }: RootsPage = {},
    time: AnyPgColumn = conversations.updatedAt,
  ): Promise<RootConversationRow[]> {
    const query = this.selectRoots()
      .where(
        after === undefined
          ? where
          : and(
              where,
              sql`(${time}, ${conversations.id}) < (${after.at.toISOString()}::timestamptz, ${after.rootId}::uuid)`,
            ),
      )
      // `nulls last` matches conversations_owner_page_idx, so the planner reads the page from the index.
      .orderBy(
        sql`${time} desc nulls last`,
        sql`${conversations.id} desc nulls last`,
      );
    return limit === undefined ? query : query.limit(limit);
  }

  /** The joined conversation's last history entry of `kind` that meets `condition` on `entry`. */
  private lastEntry(kind: string, condition: SQL) {
    const entry = alias(messages, 'entry');
    return this.db.client
      .select({
        seq: entry.seq,
        createdAt: entry.createdAt,
        content: entry.content,
      })
      .from(entry)
      .where(
        and(
          eq(entry.conversationId, conversations.id),
          eq(entry.kind, kind),
          condition,
        ),
      )
      .orderBy(desc(entry.seq))
      .limit(1);
  }

  /** Root rows with their task and, for a fork, its live source. */
  private selectRoots() {
    return this.db.client
      .select(ROOT_COLUMNS)
      .from(conversations)
      .innerJoin(runtimeTasks, eq(runtimeTasks.taskId, conversations.id))
      .leftJoin(
        sourceTask,
        and(
          eq(sourceTask.taskId, conversations.forkedFromId),
          isNull(sourceTask.deletedAt),
        ),
      )
      .leftJoin(source, eq(source.id, sourceTask.taskId));
  }

  /** Conversations meeting the condition, each joined to its version, the version's agent and the agent's owner. */
  private withOrigin(where: SQL | undefined): Promise<ConversationRow[]> {
    return this.db.client
      .select(CONVERSATION_COLUMNS)
      .from(conversations)
      .innerJoin(
        agentVersions,
        eq(agentVersions.id, conversations.agentVersionId),
      )
      .innerJoin(agents, eq(agents.id, agentVersions.agentId))
      .leftJoin(identityUsers, eq(identityUsers.id, agents.ownerId))
      .where(where);
  }
}
