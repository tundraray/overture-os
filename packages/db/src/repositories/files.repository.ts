import {
  and,
  desc,
  eq,
  getTableColumns,
  inArray,
  not,
  or,
  sql,
  type SQL,
} from 'drizzle-orm';

import { HistoryEntryKindSchema } from '@overture-os/contracts';

import type { Db } from '../db';
import {
  conversations,
  files,
  identityUsers,
  messages,
  runtimeTasks,
} from '../schema';

import { isHiddenSnapshot, seesTree } from './project-visibility';

/** A row of `files`, its bytes included. */
export type FileRow = typeof files.$inferSelect;

/** A new file; the database fills `id` and `createdAt` unless an imported file brings them (history-organisation KD-6). */
export type NewFileRow = typeof files.$inferInsert;

const { bytes: _bytes, ...withoutBytes } = getTableColumns(files);

const {
  task,
  user_message: userMessage,
  tool_result: toolResult,
} = HistoryEntryKindSchema.enum;

/**
 * Drizzle queries of `files` (conversation-files design-server.md, KD-1, KD-2): an upload or `save_file` writes a row,
 * the bytes are read by id together with the owner, and a conversation tree holds the files its entries refer to —
 * the `files` of `task` and `user_message`, the `file` of `tool_result` — and the files a conversation of the tree
 * added (history-organisation Data Model `files`). No row is changed.
 */
export class FilesRepository {
  constructor(private readonly db: Db) {}

  /** Writes the file; returns the row without its bytes. */
  async insert(row: NewFileRow) {
    const [created] = await this.db.client
      .insert(files)
      .values(row)
      .returning(withoutBytes);
    return created!;
  }

  /** The file with its bytes, only when it belongs to `ownerId`; another's and a missing id read alike. */
  async find(id: string, ownerId: string): Promise<FileRow | undefined> {
    const [row] = await this.db.client
      .select()
      .from(files)
      .where(and(eq(files.id, id), eq(files.ownerId, ownerId)));
    return row;
  }

  /**
   * The files among `ids` that belong to `ownerId`, without their bytes; another's, a missing id and a snapshot hidden
   * from him are absent.
   */
  findOwned(ids: readonly string[], ownerId: string) {
    return this.db.client
      .select(withoutBytes)
      .from(files)
      .where(
        and(
          inArray(files.id, [...ids]),
          eq(files.ownerId, ownerId),
          not(isHiddenSnapshot),
        ),
      );
  }

  /** The ids of the reader's own files among these that are snapshots hidden from him. */
  async hiddenSnapshots(
    ids: readonly string[],
    readerId: string,
  ): Promise<string[]> {
    const rows = await this.db.client
      .select({ id: files.id })
      .from(files)
      .where(
        and(
          inArray(files.id, [...ids]),
          eq(files.ownerId, readerId),
          isHiddenSnapshot,
        ),
      );
    return rows.map((row) => row.id);
  }

  /** The bytes of the files among `ids` that belong to `ownerId`; another's and a missing id are absent. */
  bytesOf(ids: readonly string[], ownerId: string) {
    return this.db.client
      .select({ id: files.id, bytes: files.bytes })
      .from(files)
      .where(and(inArray(files.id, [...ids]), eq(files.ownerId, ownerId)));
  }

  /**
   * The files of `ownerId` the entries of the tree `rootId` refer to, newest first, each once, with the conversation
   * that saved one (its name and task type), null for an upload. `unwritten` — the files of messages being delivered,
   * which no entry refers to yet, listed as if one did. The snapshots hidden from the owner are among them: an agent
   * reads this list.
   */
  listInTree(rootId: string, ownerId: string, unwritten: readonly string[]) {
    return this.inTree(
      ownerId,
      or(
        inArray(files.id, this.treeFileIds(rootId)),
        inArray(files.id, [...unwritten]),
      ),
    );
  }

  /** {@link listInTree} as the owner sees it: without the snapshots hidden from him. */
  shownInTree(rootId: string, ownerId: string) {
    return this.inTree(
      ownerId,
      and(inArray(files.id, this.treeFileIds(rootId)), not(isHiddenSnapshot)),
    );
  }

  private inTree(ownerId: string, condition: SQL | undefined) {
    return this.db.client
      .select({
        ...withoutBytes,
        addedByName: conversations.name,
        addedByType: runtimeTasks.type,
      })
      .from(files)
      .leftJoin(conversations, eq(conversations.id, files.addedBy))
      .leftJoin(runtimeTasks, eq(runtimeTasks.taskId, files.addedBy))
      .where(and(eq(files.ownerId, ownerId), condition))
      .orderBy(desc(files.createdAt), desc(files.id));
  }

  /**
   * A file by its id without its bytes, with its owner and the root of the conversation whose agent added it (null — a
   * user's upload); `deletedAt` is set when that conversation is deleted, `rootSeen` is false when the owner does not
   * see its project. A snapshot hidden from its owner reads as a missing file. The caller decides who may read it.
   */
  async findItem(id: string) {
    const [row] = await this.db.client
      .select({
        ...withoutBytes,
        ownerName: identityUsers.name,
        ownerEmail: identityUsers.email,
        rootId: runtimeTasks.rootId,
        deletedAt: runtimeTasks.deletedAt,
        rootSeen: seesTree(runtimeTasks.rootId, files.ownerId),
      })
      .from(files)
      .innerJoin(identityUsers, eq(identityUsers.id, files.ownerId))
      .leftJoin(runtimeTasks, eq(runtimeTasks.taskId, files.addedBy))
      .where(and(eq(files.id, id), not(isHiddenSnapshot)));
    return row;
  }

  /** Deletes the file with its holders; the history entries keep its summary. */
  async delete(id: string): Promise<void> {
    await this.db.client.delete(files).where(eq(files.id, id));
  }

  /**
   * The ids of the files the entries of every conversation of the tree refer to and of those a conversation of the
   * tree added: an imported file a subagent's history alone referred to is in the tree by the second.
   */
  private treeFileIds(rootId: string): SQL {
    return sql`(
      select (ref ->> 'id')::uuid
        from ${messages}
        join ${runtimeTasks} on ${runtimeTasks.taskId} = ${messages.conversationId}
        cross join lateral jsonb_array_elements(${messages.content} -> 'files') as ref
        where ${runtimeTasks.rootId} = ${rootId} and ${messages.kind} in (${task}, ${userMessage})
      union
      select (${messages.content} -> 'file' ->> 'id')::uuid
        from ${messages}
        join ${runtimeTasks} on ${runtimeTasks.taskId} = ${messages.conversationId}
        where ${runtimeTasks.rootId} = ${rootId} and ${messages.kind} = ${toolResult}
          and ${messages.content} -> 'file' ->> 'id' is not null
      union
      select ${files.id}
        from ${files}
        join ${runtimeTasks} on ${runtimeTasks.taskId} = ${files.addedBy}
        where ${runtimeTasks.rootId} = ${rootId}
    )`;
  }
}
