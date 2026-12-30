import {
  and,
  asc,
  desc,
  eq,
  gt,
  ilike,
  inArray,
  isNull,
  ne,
  sql,
} from 'drizzle-orm';
import { alias, type PgSelect } from 'drizzle-orm/pg-core';

import {
  CONVERSATION_TASK_TYPES,
  HistoryEntryKindSchema,
  HistoryEventSchema,
} from '@overture-os/contracts';

import type { Db } from '../db';
import {
  agents,
  agentVersions,
  conversations,
  documents,
  documentVersions,
  identityUsers,
  messages,
  runtimeTasks,
} from '../schema';

import { containsPattern } from './contains-pattern';
import { seesTree } from './project-visibility';
import { seenByOwner } from './seen-by-owner';

/** A row of `documents`. */
export type DocumentRow = typeof documents.$inferSelect;

/** A new row of `document_versions`. */
export type NewDocumentVersionRow = typeof documentVersions.$inferInsert;

/** The document's current version. */
const currentVersionOf = and(
  eq(documentVersions.documentId, documents.id),
  eq(documentVersions.version, documents.currentVersion),
);

/** The conversation of the agent that wrote a version; none — a person wrote it. */
const author = alias(conversations, 'author_conversation');

/** Who made a version: the writing agent's conversation `name` and the person who saved, reverted or accepted it. */
const versionAuthors = {
  writer: author.name,
  personName: identityUsers.name,
  personEmail: identityUsers.email,
};

/** The conversation of the agent that changed the pending proposal last. */
const proposalAuthor = alias(conversations, 'proposal_author_conversation');

/** The person the document's conversation runs for. */
const owner = alias(identityUsers, 'owner_user');

/** A document with the saved text of its current version, as a writer reads it before writing. */
const stored = {
  id: documents.id,
  conversationId: documents.conversationId,
  title: documents.title,
  description: documents.description,
  report: documents.report,
  updatedAt: documents.updatedAt,
  version: documentVersions.version,
  text: documentVersions.text,
};

/** A document with the saved text of its current version (`updatedAt` — the row's last write). */
export type StoredDocumentRow = Pick<
  DocumentRow,
  'id' | 'conversationId' | 'title' | 'description' | 'report' | 'updatedAt'
> & {
  readonly version: number;
  readonly text: string;
};

/**
 * A document of the notepad's scope as an agent reads it before writing (KD-3): the saved text and the text of the
 * pending proposal (null — none).
 */
export type NotepadDocumentRow = StoredDocumentRow & {
  readonly proposalText: string | null;
};

/**
 * The documents a notepad holds (document-coediting KD-6): a run's conversation for a deep agent and its subagents,
 * every conversation of the tree for a conversation's root.
 */
export type NotepadScope =
  { readonly runId: string } | { readonly rootId: string };

/**
 * A document in a list: the authors and the time are the current version's.
 */
const summary = {
  id: documents.id,
  conversationId: documents.conversationId,
  title: documents.title,
  description: documents.description,
  report: documents.report,
  version: documentVersions.version,
  ...versionAuthors,
  chars: sql<number>`char_length(${documentVersions.text})`,
  updatedAt: documentVersions.createdAt,
  proposalWriter: proposalAuthor.name,
  proposalAt: documents.proposalAt,
  proposalBase: documents.proposalBase,
};

const newestFirst = [desc(documents.updatedAt), desc(documents.id)];

/** A version in the document's history. */
const versionSummary = {
  version: documentVersions.version,
  kind: documentVersions.kind,
  ...versionAuthors,
  at: documentVersions.createdAt,
  revertedFrom: documentVersions.revertedFrom,
};

/** Joins versions with the writing agent's conversation and the person. */
function withAuthors<Query extends PgSelect>(query: Query) {
  return query
    .leftJoin(author, eq(author.id, documentVersions.authorId))
    .leftJoin(identityUsers, eq(identityUsers.id, documentVersions.userId));
}

/** Joins documents with their current version and its authors. */
function withCurrentVersion<Query extends PgSelect>(query: Query) {
  return withAuthors(query.innerJoin(documentVersions, currentVersionOf));
}

/** {@link withCurrentVersion} and the conversation of the proposal's last author: a read of the notepad's scope. */
function withProposal<Query extends PgSelect>(query: Query) {
  return withCurrentVersion(query).leftJoin(
    proposalAuthor,
    eq(proposalAuthor.id, documents.proposalAuthorId),
  );
}

const runConversation = alias(conversations, 'run_conversation');
const runVersion = alias(agentVersions, 'run_version');
const parentTask = alias(runtimeTasks, 'parent_task');
const rootConversation = alias(conversations, 'root_conversation');
const rootTask = alias(runtimeTasks, 'root_task');

/**
 * Drizzle queries of `documents` and `document_versions` (self-learning design-notepad.md KD-1, KD-4, KD-6;
 * document-coediting KD-1): the notepad of a run is the documents of its conversation, the saved text is the
 * current version's. Versions are only inserted; they go with their document by cascade.
 */
export class DocumentsRepository {
  constructor(private readonly db: Db) {}

  /** Inserts a document with an empty pointer; its version 1 and the pointer follow in the same transaction. */
  async insert(
    row: Pick<
      typeof documents.$inferInsert,
      | 'conversationId'
      | 'title'
      | 'description'
      | 'report'
      | 'createdAt'
      | 'updatedAt'
    >,
  ): Promise<Pick<DocumentRow, 'id' | 'title'>> {
    const [created] = await this.db.client
      .insert(documents)
      .values(row)
      .returning({ id: documents.id, title: documents.title });
    return created!;
  }

  /** Inserts a version; the caller holds the document's row, so its number is free. */
  async insertVersion(version: NewDocumentVersionRow): Promise<void> {
    await this.db.client.insert(documentVersions).values(version);
  }

  /** Moves the pointer to `next` only from `expected` (`null` — a new document); true when it moved. */
  async movePointer(change: {
    readonly id: number;
    readonly expected: number | null;
    readonly next: number;
  }): Promise<boolean> {
    const rows = await this.db.client
      .update(documents)
      .set({ currentVersion: change.next })
      .where(
        and(
          eq(documents.id, change.id),
          change.expected === null
            ? isNull(documents.currentVersion)
            : eq(documents.currentVersion, change.expected),
        ),
      )
      .returning({ id: documents.id });
    return rows.length > 0;
  }

  /**
   * Moves `updated_at` to now only when the row is unchanged since `readUpdatedAt` was read (KD-4); false when it
   * changed. The update locks the row, so a parallel writer sees the new time after this one's commit.
   */
  async touch(id: number, readUpdatedAt: Date): Promise<boolean> {
    const rows = await this.db.client
      .update(documents)
      .set({ updatedAt: sql`now()` })
      .where(and(eq(documents.id, id), eq(documents.updatedAt, readUpdatedAt)))
      .returning({ id: documents.id });
    return rows.length > 0;
  }

  /**
   * Moves `updated_at` to now only when the current version is still `version`: the staleness check of the
   * user's write (KD-4); false when it is not. The update locks the row before any version is inserted.
   */
  async touchAtVersion(id: number, version: number): Promise<boolean> {
    const rows = await this.db.client
      .update(documents)
      .set({ updatedAt: sql`now()` })
      .where(and(eq(documents.id, id), eq(documents.currentVersion, version)))
      .returning({ id: documents.id });
    return rows.length > 0;
  }

  /** Whether the user wrote a version of the document — their first edit (KD-2). */
  async userEdited(documentId: number): Promise<boolean> {
    const [row] = await this.db.client
      .select({ version: documentVersions.version })
      .from(documentVersions)
      .where(
        and(
          eq(documentVersions.documentId, documentId),
          isNull(documentVersions.authorId),
        ),
      )
      .limit(1);
    return row !== undefined;
  }

  /**
   * Writes an agent's text into the pending proposal and names the agent its last author (KD-3); the base is set
   * only when the proposal appears. The caller already moved `updated_at` (`touch`).
   */
  async propose(change: {
    readonly id: number;
    readonly text: string;
    readonly authorId: string;
    readonly base: number;
  }): Promise<void> {
    await this.db.client
      .update(documents)
      .set({
        proposalText: change.text,
        proposalAuthorId: change.authorId,
        proposalAt: sql`now()`,
        proposalBase: sql`coalesce(${documents.proposalBase}, ${change.base})`,
      })
      .where(eq(documents.id, change.id));
  }

  /** The pending proposal: its text, last author and the time of its last change. */
  async proposal(documentId: number): Promise<
    | {
        readonly text: string;
        readonly authorId: string;
        readonly at: Date;
      }
    | undefined
  > {
    const [row] = await this.db.client
      .select({
        text: documents.proposalText,
        authorId: documents.proposalAuthorId,
        at: documents.proposalAt,
      })
      .from(documents)
      .where(eq(documents.id, documentId));
    return row?.text == null || row.authorId === null || row.at === null
      ? undefined
      : { text: row.text, authorId: row.authorId, at: row.at };
  }

  /** Empties the pending proposal last changed at `at` and moves `updated_at` to now; false when there is no such one. */
  async clearProposal(documentId: number, at: Date): Promise<boolean> {
    const rows = await this.db.client
      .update(documents)
      .set({
        proposalText: null,
        proposalAuthorId: null,
        proposalAt: null,
        proposalBase: null,
        updatedAt: sql`now()`,
      })
      .where(and(eq(documents.id, documentId), eq(documents.proposalAt, at)))
      .returning({ id: documents.id });
    return rows.length > 0;
  }

  /** Deletes the document with its versions, proposal, holders and comments. */
  async delete(id: number): Promise<void> {
    await this.db.client.delete(documents).where(eq(documents.id, id));
  }

  /** The document's versions without their texts, newest first. */
  versions(documentId: number) {
    return withAuthors(
      this.db.client.select(versionSummary).from(documentVersions).$dynamic(),
    )
      .where(eq(documentVersions.documentId, documentId))
      .orderBy(desc(documentVersions.version));
  }

  /** One version of the document with its text. */
  async version(documentId: number, version: number) {
    const [row] = await withAuthors(
      this.db.client
        .select({ ...versionSummary, text: documentVersions.text })
        .from(documentVersions)
        .$dynamic(),
    ).where(
      and(
        eq(documentVersions.documentId, documentId),
        eq(documentVersions.version, version),
      ),
    );
    return row;
  }

  /** A document of the notepad with its saved text and its pending proposal. */
  async findInNotepad(
    scope: NotepadScope,
    id: number,
  ): Promise<NotepadDocumentRow | undefined> {
    const [row] = await withCurrentVersion(
      this.db.client
        .select({ ...stored, proposalText: documents.proposalText })
        .from(documents)
        .$dynamic(),
    ).where(and(this.inNotepad(scope), eq(documents.id, id)));
    return row;
  }

  /** The notepad's documents in the order of creation. */
  listNotepad(scope: NotepadScope) {
    return withProposal(
      this.db.client.select(summary).from(documents).$dynamic(),
    )
      .where(this.inNotepad(scope))
      .orderBy(asc(documents.id));
  }

  /**
   * The newest report document of the run written after its last `continued` event, or after its start
   * when it was never continued (KD-4).
   */
  async latestReport(
    runId: string,
  ): Promise<Pick<DocumentRow, 'id' | 'title'> | undefined> {
    const lastContinued = sql`(select max(${messages.createdAt}) from ${messages} where ${messages.conversationId} = ${runId} and ${messages.kind} = ${HistoryEntryKindSchema.enum.event} and ${messages.content} ->> 'event' = ${HistoryEventSchema.enum.continued})`;
    const [row] = await this.db.client
      .select({ id: documents.id, title: documents.title })
      .from(documents)
      .where(
        and(
          eq(documents.conversationId, runId),
          eq(documents.report, true),
          gt(documents.updatedAt, sql`coalesce(${lastContinued}, '-infinity')`),
        ),
      )
      .orderBy(...newestFirst)
      .limit(1);
    return row;
  }

  /** Past documents of the run's agent for its user, most recently changed first (KD-6). */
  past(run: { runId: string; ownerId: string }, limit: number) {
    return this.db.client
      .select({
        id: documents.id,
        title: documents.title,
        description: documents.description,
        updatedAt: documents.updatedAt,
      })
      .from(documents)
      .where(inArray(documents.conversationId, this.pastRuns(run)))
      .orderBy(...newestFirst)
      .limit(limit);
  }

  /** A past document by its number with its saved text, under the same rule as `past`. */
  async findPast(
    run: { runId: string; ownerId: string },
    id: number,
  ): Promise<StoredDocumentRow | undefined> {
    const [row] = await withCurrentVersion(
      this.db.client.select(stored).from(documents).$dynamic(),
    ).where(
      and(
        inArray(documents.conversationId, this.pastRuns(run)),
        eq(documents.id, id),
      ),
    );
    return row;
  }

  /** Documents of every run in the tree, most recently changed first, with the run's task status and proposal. */
  listInTree(rootId: string) {
    return this.inTree(
      this.db.client
        .select({ ...summary, status: runtimeTasks.status })
        .from(documents)
        .$dynamic(),
    )
      .where(eq(runtimeTasks.rootId, rootId))
      .orderBy(...newestFirst);
  }

  /** Documents of every run in the tree with their saved text, oldest first: what an export file holds (history-organisation KD-5). */
  fullInTree(rootId: string) {
    return this.db.client
      .select({
        id: documents.id,
        title: documents.title,
        description: documents.description,
        text: documentVersions.text,
        report: documents.report,
        createdAt: documents.createdAt,
        updatedAt: documents.updatedAt,
      })
      .from(documents)
      .innerJoin(documentVersions, currentVersionOf)
      .innerJoin(
        runtimeTasks,
        eq(runtimeTasks.taskId, documents.conversationId),
      )
      .where(eq(runtimeTasks.rootId, rootId))
      .orderBy(asc(documents.id));
  }

  /**
   * A document by its number with its saved text, its proposal, its owner and the root of its conversation;
   * `deletedAt` is set when that conversation is deleted, `rootSeen` is false when the owner does not see its project.
   * The caller decides who may read it.
   */
  async find(id: number) {
    const [row] = await this.inTree(
      this.db.client
        .select({
          ...summary,
          status: runtimeTasks.status,
          text: documentVersions.text,
          proposalText: documents.proposalText,
          rootId: runtimeTasks.rootId,
          deletedAt: runtimeTasks.deletedAt,
          rootSeen: seesTree(runtimeTasks.rootId, conversations.ownerId),
          ownerId: conversations.ownerId,
          ownerName: owner.name,
          ownerEmail: owner.email,
        })
        .from(documents)
        .$dynamic(),
    )
      .innerJoin(conversations, eq(conversations.id, documents.conversationId))
      .innerJoin(owner, eq(owner.id, conversations.ownerId))
      .where(eq(documents.id, id));
    return row;
  }

  /**
   * Documents of the trees of the owner's live conversations, most recently changed first, at most `limit`, each
   * with its conversation (the tree's root) and the root's title; with `titleFragment`, only those whose title
   * contains it, case aside.
   */
  listOwned(query: {
    readonly ownerId: string;
    readonly titleFragment?: string;
    readonly limit: number;
  }) {
    return this.db.client
      .select({
        id: documents.id,
        title: documents.title,
        rootId: rootConversation.id,
        rootTitle: rootConversation.title,
        updatedAt: documents.updatedAt,
      })
      .from(documents)
      .innerJoin(
        runtimeTasks,
        eq(runtimeTasks.taskId, documents.conversationId),
      )
      .innerJoin(rootConversation, eq(rootConversation.id, runtimeTasks.rootId))
      .innerJoin(rootTask, eq(rootTask.taskId, rootConversation.id))
      .where(
        and(
          isNull(rootConversation.parentId),
          seenByOwner(
            {
              conversation: rootConversation,
              task: rootTask,
              root: rootConversation,
            },
            query.ownerId,
          ),
          query.titleFragment === undefined
            ? undefined
            : ilike(documents.title, containsPattern(query.titleFragment)),
        ),
      )
      .orderBy(...newestFirst)
      .limit(query.limit);
  }

  /** The documents of the scope: the run's conversation, or every conversation whose task is in the tree. */
  private inNotepad(scope: NotepadScope) {
    if ('runId' in scope) return eq(documents.conversationId, scope.runId);
    return inArray(
      documents.conversationId,
      this.db.client
        .select({ id: runtimeTasks.taskId })
        .from(runtimeTasks)
        .where(eq(runtimeTasks.rootId, scope.rootId)),
    );
  }

  /** Joins documents with their current version, both authors' conversations and their run's task. */
  private inTree<Query extends PgSelect>(query: Query) {
    return withProposal(query).innerJoin(
      runtimeTasks,
      eq(runtimeTasks.taskId, documents.conversationId),
    );
  }

  /**
   * Conversations whose documents are past for the run (KD-6): same user, a version of the same agent,
   * an agent without a built-in key, a run started from his conversation outside the projects the user does not see,
   * not the current run. A deleted chat keeps its documents past: only the chat is marked, not what was made in it.
   */
  private pastRuns({ runId, ownerId }: { runId: string; ownerId: string }) {
    const runAgent = this.db.client
      .select({ agentId: runVersion.agentId })
      .from(runConversation)
      .innerJoin(runVersion, eq(runVersion.id, runConversation.agentVersionId))
      .where(eq(runConversation.id, runId));
    return this.db.client
      .select({ id: conversations.id })
      .from(conversations)
      .innerJoin(
        agentVersions,
        eq(agentVersions.id, conversations.agentVersionId),
      )
      .innerJoin(agents, eq(agents.id, agentVersions.agentId))
      .innerJoin(runtimeTasks, eq(runtimeTasks.taskId, conversations.id))
      .innerJoin(parentTask, eq(parentTask.taskId, runtimeTasks.parentId))
      .where(
        and(
          eq(conversations.ownerId, ownerId),
          inArray(agentVersions.agentId, runAgent),
          isNull(agents.builtinKey),
          inArray(parentTask.type, [...CONVERSATION_TASK_TYPES]),
          seesTree(runtimeTasks.rootId, ownerId),
          ne(conversations.id, runId),
        ),
      );
  }
}
