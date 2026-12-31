import { sql, type SQL } from 'drizzle-orm';
import { alias, type AnyPgColumn } from 'drizzle-orm/pg-core';

import {
  CLI_AGENT_TASK_TYPE,
  CONVERSATION_TASK_TYPES,
  ItemLevelSchema,
  TRAINER_TASK_TYPE,
  type ItemAccessLevel,
  type SharedItemKind,
  type SpaceFilter,
  type SpaceGroup,
  type SpaceItem,
} from '@overture-os/contracts';

import type { Db } from '../db';
import {
  agents,
  agentShares,
  conversations,
  documents,
  documentVersions,
  files,
  identityUsers,
  runtimeTasks,
} from '../schema';
import { isOneOf, literal } from '../schema/helpers';

import { seesTree } from './project-visibility';
import { holdsViewer, type LibraryViewer } from './shares.repository';

/** What a portion of Space reads: whose list, which group and which kinds. */
export interface SpaceListQuery {
  readonly viewer: LibraryViewer;
  readonly group: SpaceGroup;
  readonly filter: SpaceFilter;
}

/** The place of an item in the order of Space: its time in ms, its kind and its id as text. */
export interface SpacePosition {
  readonly at: number;
  readonly kind: SpaceItem['kind'];
  readonly id: string;
}

/** A document, a file or an app of the list; the columns another kind has are null. */
export type SpaceRow = {
  readonly kind: SpaceItem['kind'];
  readonly id: string;
  readonly title: string;
  readonly description: string | null;
  readonly report: boolean | null;
  readonly fileKind: string | null;
  readonly mediaType: string | null;
  readonly size: number | null;
  readonly access: ItemAccessLevel;
  /**
   * The root of the live conversation the item appeared in; null — it is deleted, its owner does not see its project,
   * or the item is an app.
   */
  readonly rootId: string | null;
  readonly updatedMs: number;
  readonly ownerId: string;
  readonly ownerName: string;
  readonly ownerEmail: string;
};

/** The levels, lowest first, as an SQL array. */
const LEVELS = sql`array[${sql.join(ItemLevelSchema.options.map(literal), sql`, `)}]`;

/** A time in whole milliseconds, the precision of the order and its cursor. */
const milliseconds = (time: AnyPgColumn): SQL =>
  sql`floor(extract(epoch from ${time}) * 1000)::float8`;

/** The root of the joined task's tree while it is live and the item's owner sees its project. */
const openRoot = (ownerId: AnyPgColumn): SQL =>
  sql`case when ${runtimeTasks.deletedAt} is null and ${seesTree(runtimeTasks.rootId, ownerId)} then ${runtimeTasks.rootId} end`;

/** The root of the joined task's tree. */
const rootTask = alias(runtimeTasks, 'root_task');

/** The joined task belongs to the tree of a user's conversation, with a CLI too, and neither it nor a task above it is a trainer. */
const inConversation = sql`exists (select 1 from ${runtimeTasks} ${rootTask} where ${rootTask.taskId} = ${runtimeTasks.rootId} and ${isOneOf(rootTask.type, [...CONVERSATION_TASK_TYPES, CLI_AGENT_TASK_TYPE])})
  and ${runtimeTasks.taskId} not in (select task_id from under_trainer)`;

/** The joined task belongs to a conversation of the project. */
const inProject = (projectId: string): SQL =>
  sql`exists (select 1 from ${conversations} project_root where project_root.id = ${runtimeTasks.rootId} and project_root.project_id = ${projectId})`;

/** A person's own app a list may show. */
const personalApp = sql`${agents.kind} = 'app' and ${agents.pluginId} is null and ${agents.deletedAt} is null and ${agents.activeVersionId} is not null`;

/**
 * Drizzle queries of the items of Space over `documents`, `files` and `agents`: a person's own items and the ones
 * others opened to him. There is no table of items.
 */
export class SpaceRepository {
  constructor(private readonly db: Db) {}

  /** A portion after `after`, last changed first, at most `limit` items. */
  async page(
    query: SpaceListQuery,
    after: SpacePosition | undefined,
    limit: number,
  ): Promise<SpaceRow[]> {
    const start =
      after === undefined
        ? sql`true`
        : sql`(items."updatedMs", items.kind, items.id) < (${after.at}::float8, ${after.kind}::text, ${after.id}::text)`;

    const result = await this.db.client.execute<SpaceRow>(sql`
      ${this.items(query)}
      ${this.namedItems()}
        where ${start}
        order by items."updatedMs" desc, items.kind desc, items.id desc
        limit ${limit}`);

    return result.rows;
  }

  /** The number of items of the whole list. */
  async count(query: SpaceListQuery): Promise<number> {
    const result = await this.db.client.execute<{ total: number }>(
      sql`${this.items(query)} select count(*)::int as total from items`,
    );

    return result.rows[0]!.total;
  }

  /** Every document of the project's conversations Space shows the viewer in either group, last changed first. */
  async projectDocuments(
    viewer: LibraryViewer,
    projectId: string,
  ): Promise<SpaceRow[]> {
    const lists = [this.ownLists(viewer.id), this.sharedLists(viewer)].map(
      ({ documents: list }) => sql`${list} and ${inProject(projectId)}`,
    );

    const result = await this.db.client.execute<SpaceRow>(sql`
      ${this.withItems(viewer.id, lists)}
      ${this.namedItems()}
        order by items."updatedMs" desc, items.id desc`);

    return result.rows;
  }

  /** Whether the document or the file is among the viewer's own items. */
  async isMine(
    viewer: LibraryViewer,
    item: { readonly kind: SharedItemKind; readonly id: string },
  ): Promise<boolean> {
    const filter = item.kind === 'document' ? 'documents' : 'files';

    const result = await this.db.client.execute(
      sql`${this.items({ viewer, group: 'mine', filter })} select 1 from items where items.id = ${item.id}`,
    );

    return result.rows.length > 0;
  }

  /** The items of the list with their owners' names. */
  private namedItems(): SQL {
    return sql`select items.*, ${identityUsers.name} as "ownerName", ${identityUsers.email} as "ownerEmail"
        from items join ${identityUsers} on ${identityUsers.id} = items."ownerId"`;
  }

  /** The `with` clause of the list `items` of a query. */
  private items({ viewer, group, filter }: SpaceListQuery): SQL {
    const lists =
      group === 'mine' ? this.ownLists(viewer.id) : this.sharedLists(viewer);

    const chosen = filter === 'all' ? Object.values(lists) : [lists[filter]];
    return this.withItems(viewer.id, chosen);
  }

  /** The `with` clause of `items` over these lists; the tasks under the viewer's trainers are found once for it. */
  private withItems(viewerId: string, lists: readonly SQL[]): SQL {
    return sql`with recursive under_trainer as (
        select ${runtimeTasks.taskId} as task_id
          from ${runtimeTasks} join ${conversations} on ${conversations.id} = ${runtimeTasks.taskId}
          where ${conversations.ownerId} = ${viewerId} and ${runtimeTasks.type} = ${TRAINER_TASK_TYPE}
        union
        select ${runtimeTasks.taskId}
          from ${runtimeTasks} join under_trainer on ${runtimeTasks.parentId} = under_trainer.task_id
      ), items as (${sql.join([...lists], sql` union all `)})`;
  }

  private ownLists(ownerId: string): Record<Exclude<SpaceFilter, 'all'>, SQL> {
    const access = sql`'owner'`;
    return {
      documents: sql`${this.documentItems(access)}
        where ${conversations.ownerId} = ${ownerId} and ${inConversation}`,
      files: sql`${this.fileItems(access)}
        where ${files.ownerId} = ${ownerId} and ${inConversation}`,
      apps: sql`${this.appItems(access)}
        where ${agents.ownerId} = ${ownerId} and ${personalApp}`,
    };
  }

  /** Each item once, at the highest level of the holder rows that name the viewer. */
  private sharedLists(
    viewer: LibraryViewer,
  ): Record<Exclude<SpaceFilter, 'all'>, SQL> {
    const access = sql`(${LEVELS})[held.rank]`;

    const held = (subject: AnyPgColumn) =>
      sql`join (
          select ${subject} as subject_id, max(array_position(${LEVELS}, ${agentShares.level})) as rank
            from ${agentShares}
            where ${subject} is not null and ${holdsViewer(this.db, viewer)}
            group by ${subject}
        ) held on held.subject_id`;

    return {
      documents: sql`${this.documentItems(access)}
        ${held(agentShares.documentId)} = ${documents.id}
        where ${conversations.ownerId} <> ${viewer.id}`,
      files: sql`${this.fileItems(access)}
        ${held(agentShares.fileId)} = ${files.id}
        where ${files.ownerId} <> ${viewer.id}`,
      apps: sql`${this.appItems(access)}
        ${held(agentShares.agentId)} = ${agents.id}
        where ${agents.ownerId} <> ${viewer.id} and ${personalApp}`,
    };
  }

  private documentItems(access: SQL): SQL {
    return sql`select 'document' as kind, ${documents.id}::text as id, ${documents.title} as title,
        ${documents.description} as description, ${documents.report} as report,
        null::text as "fileKind", null::text as "mediaType", null::int as size, ${access} as access,
        ${openRoot(conversations.ownerId)} as "rootId", ${milliseconds(documentVersions.createdAt)} as "updatedMs",
        ${conversations.ownerId} as "ownerId"
      from ${documents}
      join ${documentVersions} on ${documentVersions.documentId} = ${documents.id} and ${documentVersions.version} = ${documents.currentVersion}
      join ${conversations} on ${conversations.id} = ${documents.conversationId}
      join ${runtimeTasks} on ${runtimeTasks.taskId} = ${documents.conversationId}`;
  }

  /** The files agents saved; a person's own upload has no `added_by` and drops out of the join. */
  private fileItems(access: SQL): SQL {
    return sql`select 'file' as kind, ${files.id}::text as id, ${files.name} as title,
        null::text as description, null::boolean as report,
        ${files.kind} as "fileKind", ${files.mediaType} as "mediaType", ${files.size} as size, ${access} as access,
        ${openRoot(files.ownerId)} as "rootId", ${milliseconds(files.createdAt)} as "updatedMs", ${files.ownerId} as "ownerId"
      from ${files}
      join ${runtimeTasks} on ${runtimeTasks.taskId} = ${files.addedBy}`;
  }

  private appItems(access: SQL): SQL {
    return sql`select 'app' as kind, ${agents.id}::text as id, ${agents.name} as title,
        ${agents.description} as description, null::boolean as report,
        null::text as "fileKind", null::text as "mediaType", null::int as size, ${access} as access,
        null::uuid as "rootId", ${milliseconds(agents.updatedAt)} as "updatedMs", ${agents.ownerId} as "ownerId"
      from ${agents}`;
  }
}
