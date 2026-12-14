import type { Hypothesis } from '@overture-os/contracts';
import {
  and,
  asc,
  desc,
  eq,
  exists,
  getTableColumns,
  inArray,
  isNotNull,
  isNull,
  not,
  or,
  sql,
  type SQL,
  type SQLWrapper,
} from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import type { Db } from '../db';
import {
  agentShares,
  agentVersions,
  agents,
  identityRoles,
  pluginEnablements,
} from '../schema';

/** A row of `agents`. */
export type AgentRow = typeof agents.$inferSelect;

/**
 * An agent with a version: `versionId` and `version` are the version's id and number, `content` its
 * definition — the active version, or for a record of a plugin in the viewer's list the version the plugin's
 * active release names (plugins KD-3). `pluginName` — the name of the plugin the record belongs to, `null`
 * when it belongs to none. `kind` and `content` are read by the api, which owns their shape.
 */
export type AgentRecordRow = AgentRow & {
  readonly versionId: string;
  readonly version: number;
  readonly content: unknown;
  readonly pluginName: string | null;
};

/** A row of the viewer's list: `enabled` — on a plugin, whether the viewer turned it on; `null` on other kinds. */
export type VisibleAgentRow = AgentRecordRow & {
  readonly enabled: boolean | null;
};

/** A version of a plugin — a release (plugins KD-4): its number, when and by whom it was made. */
export interface PluginVersionRow {
  readonly id: string;
  readonly number: number;
  readonly createdAt: Date;
  /** `null` — not a person, or the author's account is gone. */
  readonly authorId: string | null;
}

/**
 * A group a name is unique in (plugins KD-2): an owner's personal records and plugins, the records of one
 * plugin, the plugins of the company, the built-in records.
 */
export type NameGroup =
  | { readonly ownerId: string }
  | { readonly pluginId: string }
  | 'plugins'
  | 'builtin';

/** A version with its agent's kind: what a conversation runs on (KD-6). */
export interface AgentVersionRow {
  readonly id: string;
  readonly agentId: string;
  readonly kind: string;
  /** The agent's name and description now. */
  readonly name: string;
  readonly description: string;
  readonly number: number;
  readonly content: unknown;
  readonly ownerId: string | null;
  readonly pluginId: string | null;
  /** The agent's active version; `null` — a draft record a training wrote. */
  readonly activeVersionId: string | null;
  /** Set on a version a training or test run proposed. */
  readonly hypothesis: Hypothesis | null;
  /** The training or test run that wrote the version; `null` — a user wrote it. */
  readonly trainingId: string | null;
  /** The training or test run that wrote the agent's first version, so created the record; `null` — a user did. */
  readonly recordTrainingId: string | null;
}

/** A holder row of an agent's audience: exactly one of "everyone", a role and a user is set. */
export type AgentShareRow = Pick<
  typeof agentShares.$inferSelect,
  'agentId' | 'everyone' | 'roleId' | 'userId'
>;

/** Who looks: the user, whether they are enabled, and the roles they are in now. */
export interface LibraryViewer {
  readonly id: string;
  readonly active: boolean;
  readonly roleIds: readonly string[];
}

/** One panel agent by id, or the panel's list: the built-in records and the plugins (plugins KD-8). */
export type AgentPanelQuery = { readonly id: string } | 'list';

export interface NewAgentRow {
  /** Chosen before the save when a card named it (deep-agents KD-3); absent — the database's. */
  readonly id?: string;
  /** `null` — a system record, created by an administrator (design-library KD-11). */
  readonly ownerId: string | null;
  /** The plugin the record goes into (plugins KD-2); absent — not a record of a plugin. */
  readonly pluginId?: string;
  readonly name: string;
  readonly description: string;
  readonly offerInChat: boolean;
  readonly kind: string;
  /** The content of version 1. */
  readonly content: unknown;
  /** The author of version 1. */
  readonly authorId: string;
}

/** A draft skill a training writes: a personal record without an active version, its version 1 by the training. */
export interface NewDraftRow {
  readonly ownerId: string;
  readonly name: string;
  readonly description: string;
  readonly offerInChat: boolean;
  readonly kind: string;
  /** The content of version 1. */
  readonly content: unknown;
  /** The training that wrote version 1. */
  readonly trainingId: string;
}

export type AgentInsertOutcome =
  | { readonly outcome: 'inserted'; readonly id: string }
  | { readonly outcome: 'name_taken' };

/** The holders a personal record or a plugin gets (design-library KD-10). */
export interface AgentHolderIds {
  readonly everyone: boolean;
  readonly roleIds: readonly string[];
  readonly userIds: readonly string[];
}

/** SQLSTATE unique_violation. */
const UNIQUE_VIOLATION = '23505';
const NAME_INDEXES = new Set([
  'agents_owner_name_idx',
  'agents_plugin_member_name_idx',
  'agents_plugin_name_idx',
  'agents_system_name_idx',
]);
const VERSION_NUMBER_KEY = 'agent_versions_agent_number_key';

/** The constraint of a unique violation in the error chain; `undefined` — not a unique violation. */
function uniqueViolation(error: unknown): string | undefined {
  for (let current = error; current instanceof Error; current = current.cause) {
    const { code, constraint } = current as {
      code?: unknown;
      constraint?: unknown;
    };
    if (code === UNIQUE_VIOLATION && typeof constraint === 'string')
      return constraint;
  }
  return undefined;
}

function isNameCollision(error: unknown): boolean {
  const constraint = uniqueViolation(error);
  return constraint !== undefined && NAME_INDEXES.has(constraint);
}

// ---------- Conditions ----------

const notDeleted = isNull(agents.deletedAt);

/** The plugin of the record being filtered, and the plugin's active version — its release (plugins KD-3). */
const plugin = alias(agents, 'plugin');
const pluginRelease = alias(agentVersions, 'plugin_release');
/** Another record of the same plugin, for the name rule of the list (KD-3). */
const sibling = alias(agents, 'sibling');

/** Whether the release of the joined plugin names the record with this id (and, given, this version). */
function releaseNames(recordId: SQLWrapper, versionId?: SQLWrapper): SQL {
  const pair =
    versionId === undefined
      ? sql`jsonb_build_object('recordId', ${recordId})`
      : sql`jsonb_build_object('recordId', ${recordId}, 'versionId', ${versionId})`;
  return sql`(${pluginRelease.content} -> 'records') @> jsonb_build_array(${pair})`;
}

/** A holder row of the agent `agentId` that meets `holder`. */
function holderExists(db: Db, agentId: SQLWrapper, holder: SQL): SQL {
  return exists(
    db.client
      .select({ one: sql`1` })
      .from(agentShares)
      .where(and(eq(agentShares.agentId, agentId), holder)),
  );
}

/**
 * A holder row naming the viewer: himself, one of his roles, or "everyone" when his roles hold the built-in
 * "All users" (`IdentityRolesRepository.ofUser` decides who does).
 */
function viewerHolder(db: Db, viewer: LibraryViewer): SQL {
  if (viewer.roleIds.length === 0) return eq(agentShares.userId, viewer.id);
  const roleIds = [...viewer.roleIds];
  const holdsEveryone = exists(
    db.client
      .select({ one: sql`1` })
      .from(identityRoles)
      .where(
        and(
          eq(identityRoles.builtinKind, 'everyone'),
          inArray(identityRoles.id, roleIds),
        ),
      ),
  );
  return (
    or(
      eq(agentShares.userId, viewer.id),
      inArray(agentShares.roleId, roleIds),
      and(eq(agentShares.everyone, true), holdsEveryone),
    ) ?? sql`false`
  );
}

/** Whether the viewer turned the plugin `pluginId` on (KD-5). */
function enabledBy(db: Db, pluginId: SQLWrapper, viewer: LibraryViewer): SQL {
  return exists(
    db.client
      .select({ one: sql`1` })
      .from(pluginEnablements)
      .where(
        and(
          eq(pluginEnablements.userId, viewer.id),
          eq(pluginEnablements.pluginId, pluginId),
        ),
      ),
  );
}

/**
 * The first source and the second of the list (plugins KD-3), records without a plugin in their active
 * version, none deleted: the built-in records (no owner), the viewer's own records with his plugins, and the
 * records and plugins he holds (design-library KD-10).
 */
function ownSource(db: Db, viewer: LibraryViewer): SQL {
  return (
    and(
      isNull(agents.pluginId),
      notDeleted,
      or(
        isNull(agents.ownerId),
        eq(agents.ownerId, viewer.id),
        holderExists(db, agents.id, viewerHolder(db, viewer)),
      ),
    ) ?? sql`false`
  );
}

/**
 * The third source (plugins KD-3): the records of a plugin that is not deleted, that the viewer owns or holds
 * and has turned on. The version join keeps only the records its release names, each in the named version;
 * the record's deletion mark does not count, except that a deleted record gives way to a record not deleted of
 * the same name the release also names.
 */
function pluginSource(db: Db, viewer: LibraryViewer): SQL {
  const liveNamesake = exists(
    db.client
      .select({ one: sql`1` })
      .from(sibling)
      .where(
        and(
          eq(sibling.pluginId, agents.pluginId),
          sql`${sibling.id} <> ${agents.id}`,
          isNull(sibling.deletedAt),
          sql`lower(${sibling.name}) = lower(${agents.name})`,
          releaseNames(sibling.id),
        ),
      ),
  );
  return (
    and(
      isNotNull(agents.pluginId),
      eq(plugin.kind, 'plugin'),
      isNull(plugin.deletedAt),
      or(
        eq(plugin.ownerId, viewer.id),
        holderExists(db, plugin.id, viewerHolder(db, viewer)),
      ),
      enabledBy(db, plugin.id, viewer),
      or(notDeleted, not(liveNamesake)),
    ) ?? sql`false`
  );
}

/**
 * The version a row of the list comes in: the active version of a record without a plugin, the version the
 * plugin's release names for a record of a plugin (KD-3).
 */
const listVersion =
  or(
    and(isNull(agents.pluginId), eq(agentVersions.id, agents.activeVersionId)),
    and(
      isNotNull(agents.pluginId),
      eq(agentVersions.agentId, agents.id),
      releaseNames(agents.id, agentVersions.id),
    ),
  ) ?? sql`false`;

/** The list procedure as one condition (plugins KD-3): a disabled viewer sees nothing, otherwise the three sources. */
function visibleTo(db: Db, viewer: LibraryViewer): SQL {
  if (!viewer.active) return sql`false`;
  return or(ownSource(db, viewer), pluginSource(db, viewer)) ?? sql`false`;
}

/** The panel condition (plugins KD-8): built-in records, plugins and the records of plugins not deleted; none deleted. */
const inPanel =
  and(
    notDeleted,
    or(
      isNull(agents.ownerId),
      eq(agents.kind, 'plugin'),
      and(isNotNull(agents.pluginId), isNull(plugin.deletedAt)),
    ),
  ) ?? sql`false`;

/** The columns of an agent row with its version (the joined `agent_versions`) and its plugin's name. */
const RECORD_COLUMNS = {
  ...getTableColumns(agents),
  versionId: agentVersions.id,
  version: agentVersions.number,
  content: agentVersions.content,
  pluginName: plugin.name,
};

/**
 * By name without regard to case, agents of one name earliest created first, then by id — the name winner
 * (KD-5) takes the first of several colleagues' agents in this order.
 */
const NAME_ORDER = [
  sql`lower(${agents.name})`,
  asc(agents.createdAt),
  asc(agents.id),
];

function nameGroupCondition(group: NameGroup): SQL | undefined {
  if (group === 'builtin') return isNull(agents.ownerId);
  if (group === 'plugins') return eq(agents.kind, 'plugin');
  if ('pluginId' in group) return eq(agents.pluginId, group.pluginId);
  return and(
    eq(agents.ownerId, group.ownerId),
    isNull(agents.pluginId),
    sql`${agents.kind} <> 'plugin'`,
  );
}

function panelQueryCondition(query: AgentPanelQuery): SQL | undefined {
  if (query === 'list')
    return or(isNull(agents.ownerId), eq(agents.kind, 'plugin'));
  return eq(agents.id, query.id);
}

/**
 * Drizzle queries of `agents`, `agent_versions` and `agent_shares`. The only place that reads and writes
 * the catalogue tables (ADR-0016). Agents are read under the visibility procedure (design-library.md) by {@link findVisible}, and under the panel condition
 * by {@link findInPanel}, which never finds a personal agent (KD-2); each with a version. A deleted
 * agent answers as a missing one in both, except a record of a plugin its release still names (plugins
 * KD-3, KD-4). The admin right takes
 * no part in either (DC-3). Authors and holders come by id: their names live in `identity`.
 */
export class AgentsRepository {
  constructor(private readonly db: Db) {}

  /**
   * The viewer's list in one read (plugins KD-3), or the one row with this id when it is in the list: the
   * built-in records, his own records and the plugins he owns or holds in their active versions, and the
   * records of the plugins he turned on in the versions their releases name; in {@link NAME_ORDER}. Every
   * read of the user routes and of the agents' record operations goes through here (KD-2).
   */
  findVisible(viewer: LibraryViewer, id?: string): Promise<VisibleAgentRow[]> {
    return this.db.client
      .select({
        ...RECORD_COLUMNS,
        enabled: sql<
          boolean | null
        >`case when ${agents.kind} = 'plugin' then ${enabledBy(this.db, agents.id, viewer)} end`,
      })
      .from(agents)
      .leftJoin(plugin, eq(plugin.id, agents.pluginId))
      .leftJoin(pluginRelease, eq(pluginRelease.id, plugin.activeVersionId))
      .innerJoin(agentVersions, listVersion)
      .where(
        and(
          visibleTo(this.db, viewer),
          id === undefined ? undefined : eq(agents.id, id),
        ),
      )
      .orderBy(...NAME_ORDER);
  }

  /** The records of the plugin with their active versions, deleted ones too (plugins KD-4: the draft). */
  findPluginRecords(pluginId: string): Promise<AgentRecordRow[]> {
    return this.where(eq(agents.pluginId, pluginId));
  }

  /** The versions of the plugin — its releases — newest first (plugins KD-4). */
  pluginVersions(pluginId: string): Promise<PluginVersionRow[]> {
    return this.db.client
      .select({
        id: agentVersions.id,
        number: agentVersions.number,
        createdAt: agentVersions.createdAt,
        authorId: agentVersions.authorId,
      })
      .from(agentVersions)
      .where(eq(agentVersions.agentId, pluginId))
      .orderBy(desc(agentVersions.number));
  }

  /** Turns the plugin on for the user; a second time changes nothing (plugins KD-5). */
  async enablePlugin(userId: string, pluginId: string): Promise<void> {
    await this.db.client
      .insert(pluginEnablements)
      .values({ userId, pluginId })
      .onConflictDoNothing();
  }

  /** Turns the plugin off for the user: deletes his enablement row, if there is one (plugins KD-5). */
  async disablePlugin(userId: string, pluginId: string): Promise<void> {
    await this.db.client
      .delete(pluginEnablements)
      .where(
        and(
          eq(pluginEnablements.userId, userId),
          eq(pluginEnablements.pluginId, pluginId),
        ),
      );
  }

  /**
   * The default agent with this key and its active version, without a visibility check (data-model
   * design-agents.md, port `RecordLibrary`): it exists always and is never deleted.
   */
  async findBuiltin(builtinKey: string): Promise<AgentRecordRow | undefined> {
    const [row] = await this.where(eq(agents.builtinKey, builtinKey));
    return row;
  }

  /** The agent with its active version, deleted or not: a test run's view reads it (design-test-run.md, KD-6). */
  async findAny(id: string): Promise<AgentRecordRow | undefined> {
    const [row] = await this.where(eq(agents.id, id));
    return row;
  }

  /**
   * A version by its id with its agent's kind, whatever the agent's visibility or deletion mark: a
   * conversation reads the version it started on (KD-6).
   */
  findVersion(id: string): Promise<AgentVersionRow | undefined> {
    return this.versionWhere(eq(agentVersions.id, id));
  }

  /**
   * The versions with these ids in one read, whatever their agents' visibility or deletion mark: the ids come
   * from the viewer's list and a version never changes (plugins design-skills.md, KD-2).
   */
  async findVersions(ids: readonly string[]): Promise<AgentVersionRow[]> {
    if (ids.length === 0) return [];
    return this.versionsWhere(inArray(agentVersions.id, [...ids]));
  }

  /**
   * The versions of the trained agent a training or test run proposed, by number ascending; the versions of
   * skills the same training wrote are left out.
   */
  trainingVersions(trainingId: string): Promise<AgentVersionRow[]> {
    return this.versionsWhere(
      and(
        eq(agentVersions.trainingId, trainingId),
        sql`${agents.kind} <> 'skill'`,
      ) ?? sql`false`,
    );
  }

  private async versionWhere(
    condition: SQL,
  ): Promise<AgentVersionRow | undefined> {
    const [row] = await this.versionsWhere(condition);
    return row;
  }

  private versionsWhere(condition: SQL): Promise<AgentVersionRow[]> {
    return this.db.client
      .select({
        id: agentVersions.id,
        agentId: agentVersions.agentId,
        kind: agents.kind,
        name: agents.name,
        description: agents.description,
        number: agentVersions.number,
        content: agentVersions.content,
        ownerId: agents.ownerId,
        pluginId: agents.pluginId,
        activeVersionId: agents.activeVersionId,
        hypothesis: agentVersions.hypothesis,
        trainingId: agentVersions.trainingId,
        recordTrainingId: sql<
          string | null
        >`(select first_version.training_id from ${agentVersions} first_version where first_version.agent_id = ${agents.id} and first_version.number = 1)`,
      })
      .from(agentVersions)
      .innerJoin(agents, eq(agents.id, agentVersions.agentId))
      .where(condition)
      .orderBy(asc(agentVersions.number));
  }

  /** The agents of the admin panel, in the same order: all of them, one list, or one by id when the panel shows it. */
  findInPanel(query: AgentPanelQuery): Promise<AgentRecordRow[]> {
    return this.where(and(inPanel, panelQueryCondition(query)) ?? sql`false`);
  }

  /** The holder rows of the agents, by the id of the holder row. */
  async sharesOf(agentIds: readonly string[]): Promise<AgentShareRow[]> {
    if (agentIds.length === 0) return [];
    return this.db.client
      .select({
        agentId: agentShares.agentId,
        everyone: agentShares.everyone,
        roleId: agentShares.roleId,
        userId: agentShares.userId,
      })
      .from(agentShares)
      .where(inArray(agentShares.agentId, [...agentIds]))
      .orderBy(asc(agentShares.id));
  }

  /**
   * Names of the records of one name group (plugins KD-2), the agent `exceptId`, deleted agents and drafts
   * without an active version left out, as the name indexes do — the input of the name rule (DC-8).
   */
  async names(group: NameGroup, exceptId?: string): Promise<string[]> {
    const rows = await this.db.client
      .select({ id: agents.id, name: agents.name })
      .from(agents)
      .where(
        and(
          notDeleted,
          isNotNull(agents.activeVersionId),
          nameGroupCondition(group),
        ),
      );
    return rows.filter((row) => row.id !== exceptId).map((row) => row.name);
  }

  /** Whether the agent exists and is not deleted. */
  async exists(id: string): Promise<boolean> {
    const [row] = await this.db.client
      .select({ id: agents.id })
      .from(agents)
      .where(and(eq(agents.id, id), notDeleted));
    return row !== undefined;
  }

  /**
   * Adds the agent, its version 1 by the author and points the agent at it. A name taken under a name
   * index answers `name_taken`, not an error; it comes from the database, so a transaction it ran in is
   * aborted and must be rolled back.
   */
  async insert(agent: NewAgentRow): Promise<AgentInsertOutcome> {
    try {
      const id = await this.insertRow(agent);
      const versionId = await this.insertFirstVersion(id, agent.content, {
        authorId: agent.authorId,
      });
      await this.db.client
        .update(agents)
        .set({ activeVersionId: versionId })
        .where(eq(agents.id, id));
      return { outcome: 'inserted', id };
    } catch (error) {
      if (isNameCollision(error)) return { outcome: 'name_taken' };
      throw error;
    }
  }

  /**
   * Adds a draft: the record and its version 1 by the training, the pointer left empty, so no read of records
   * finds it and its name is taken by no index until {@link activateDraft}.
   */
  async insertDraft(
    draft: NewDraftRow,
  ): Promise<{ readonly id: string; readonly versionId: string }> {
    const id = await this.insertRow(draft);
    const versionId = await this.insertFirstVersion(id, draft.content, {
      trainingId: draft.trainingId,
    });
    return { id, versionId };
  }

  /**
   * Points a draft — a record without an active version — at `versionId`. `name_taken` — a record of the
   * owner already holds its name; it comes from the database and aborts the transaction it ran in.
   */
  async activateDraft(change: {
    readonly agentId: string;
    readonly versionId: string;
  }): Promise<'activated' | 'name_taken'> {
    try {
      const [agent] = await this.db.client
        .update(agents)
        .set({ activeVersionId: change.versionId, updatedAt: sql`now()` })
        .where(
          and(
            eq(agents.id, change.agentId),
            notDeleted,
            isNull(agents.activeVersionId),
          ),
        )
        .returning({ id: agents.id });
      if (agent === undefined)
        throw new Error(`agent ${change.agentId} is not a draft`);
      return 'activated';
    } catch (error) {
      if (isNameCollision(error)) return 'name_taken';
      throw error;
    }
  }

  private async insertRow(
    agent: Omit<NewAgentRow, 'content' | 'authorId'>,
  ): Promise<string> {
    const [row] = await this.db.client
      .insert(agents)
      .values({
        ...(agent.id === undefined ? {} : { id: agent.id }),
        ownerId: agent.ownerId,
        pluginId: agent.pluginId ?? null,
        name: agent.name,
        description: agent.description,
        offerInChat: agent.offerInChat,
        kind: agent.kind,
      })
      .returning({ id: agents.id });
    if (row === undefined) throw new Error('agents insert returned no row');
    return row.id;
  }

  private async insertFirstVersion(
    agentId: string,
    content: unknown,
    author: { readonly authorId: string } | { readonly trainingId: string },
  ): Promise<string> {
    const [version] = await this.db.client
      .insert(agentVersions)
      .values({ agentId, number: 1, content, ...author })
      .returning({ id: agentVersions.id });
    if (version === undefined)
      throw new Error(
        `agent_versions insert of agent ${agentId} returned no row`,
      );
    return version.id;
  }

  /**
   * Adds a version with the agent's next number; the agent row and its pointer stay (KD-3). `number_taken` —
   * a concurrent write took the number; it comes from the database and aborts the transaction it ran in. The
   * author is a user or a training (self-learning design-training.md, KD-6); a skill version a training
   * writes has no hypothesis.
   */
  async createVersion(
    version: {
      readonly agentId: string;
      readonly content: unknown;
    } & (
      | { readonly authorId: string }
      | {
          readonly trainingId: string;
          readonly hypothesis: Hypothesis | null;
        }
    ),
  ): Promise<
    | {
        readonly outcome: 'created';
        readonly id: string;
        readonly number: number;
      }
    | { readonly outcome: 'number_taken' }
  > {
    try {
      const [row] = await this.db.client
        .insert(agentVersions)
        .values({
          agentId: version.agentId,
          number: sql`(select coalesce(max(${agentVersions.number}), 0) + 1 from ${agentVersions} where ${agentVersions.agentId} = ${version.agentId})`,
          content: version.content,
          ...('authorId' in version
            ? { authorId: version.authorId }
            : {
                trainingId: version.trainingId,
                hypothesis: version.hypothesis,
              }),
        })
        .returning({ id: agentVersions.id, number: agentVersions.number });
      if (row === undefined)
        throw new Error(
          `agent_versions insert of agent ${version.agentId} returned no row`,
        );
      return { outcome: 'created', ...row };
    } catch (error) {
      if (uniqueViolation(error) === VERSION_NUMBER_KEY)
        return { outcome: 'number_taken' };
      throw error;
    }
  }

  /**
   * Points the agent at `versionId` with its name and description, in one guarded update: only while the
   * agent is not deleted and active in the version numbered `expectedNumber` (KD-3). A concurrent save of
   * the same agent waits on the row and then finds its number no longer active — `stale`. `name_taken`
   * comes from the database and aborts the transaction it ran in. `offerInChat` — a skill's save writes its
   * auto-invocation with them (plugins design-skills.md KD-3); absent — the row keeps its own.
   */
  async activateVersion(change: {
    readonly agentId: string;
    readonly versionId: string;
    readonly expectedNumber: number;
    readonly name: string;
    readonly description: string;
    readonly offerInChat?: boolean;
  }): Promise<'activated' | 'stale' | 'name_taken'> {
    const expectedVersion = this.db.client
      .select({ id: agentVersions.id })
      .from(agentVersions)
      .where(
        and(
          eq(agentVersions.agentId, change.agentId),
          eq(agentVersions.number, change.expectedNumber),
        ),
      );
    try {
      const [agent] = await this.db.client
        .update(agents)
        .set({
          activeVersionId: change.versionId,
          name: change.name,
          description: change.description,
          ...(change.offerInChat === undefined
            ? {}
            : { offerInChat: change.offerInChat }),
          updatedAt: sql`now()`,
        })
        .where(
          and(
            eq(agents.id, change.agentId),
            notDeleted,
            inArray(agents.activeVersionId, expectedVersion),
          ),
        )
        .returning({ id: agents.id });
      return agent === undefined ? 'stale' : 'activated';
    } catch (error) {
      if (isNameCollision(error)) return 'name_taken';
      throw error;
    }
  }

  /** Replaces the agent's holders; the version stays (DC-11). */
  async replaceHolders(
    agentId: string,
    holders: AgentHolderIds,
  ): Promise<void> {
    await this.db.client
      .delete(agentShares)
      .where(eq(agentShares.agentId, agentId));
    const rows = [
      ...(holders.everyone ? [{ agentId, everyone: true }] : []),
      ...holders.roleIds.map((roleId) => ({ agentId, roleId })),
      ...holders.userIds.map((userId) => ({ agentId, userId })),
    ];
    if (rows.length > 0) await this.db.client.insert(agentShares).values(rows);
  }

  /** Marks the agent deleted (KD-7); its versions, holders and memory records stay as rows. */
  async markDeleted(id: string): Promise<void> {
    await this.db.client
      .update(agents)
      .set({ deletedAt: sql`now()` })
      .where(and(eq(agents.id, id), notDeleted));
  }

  /**
   * Lifts the deletion mark of the agent (plugins KD-4: a record put back into its plugin). `name_taken` — a
   * record not deleted holds its name in the group; it comes from the database and aborts the transaction it
   * ran in.
   */
  async restore(id: string): Promise<'restored' | 'name_taken'> {
    try {
      await this.db.client
        .update(agents)
        .set({ deletedAt: null })
        .where(and(eq(agents.id, id), isNotNull(agents.deletedAt)));
      return 'restored';
    } catch (error) {
      if (isNameCollision(error)) return 'name_taken';
      throw error;
    }
  }

  /** Agents meeting the condition with their active versions and plugins' names, in {@link NAME_ORDER}. */
  private where(where: SQL): Promise<AgentRecordRow[]> {
    return this.db.client
      .select(RECORD_COLUMNS)
      .from(agents)
      .leftJoin(plugin, eq(plugin.id, agents.pluginId))
      .innerJoin(agentVersions, eq(agentVersions.id, agents.activeVersionId))
      .where(where)
      .orderBy(...NAME_ORDER);
  }
}
