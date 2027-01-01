import { and, asc, eq, exists, inArray, or, sql, type SQL } from 'drizzle-orm';

import type { ItemAudienceBody, ItemLevel } from '@overture-os/contracts';

import type { Db } from '../db';
import { agentShares, identityRoles } from '../schema';

/** Who looks: the user, whether they are enabled, and the roles they are in now. */
export interface LibraryViewer {
  readonly id: string;
  readonly active: boolean;
  readonly roleIds: readonly string[];
}

/** What is shared: an agent of any kind, a document, a file or a project. */
export type SharedSubject =
  | { readonly agentId: string }
  | { readonly documentId: number }
  | { readonly fileId: string }
  | { readonly projectId: string };

/** A holder row: exactly one of "everyone", a role and a user is set. */
export type ShareRow = Pick<
  typeof agentShares.$inferSelect,
  'everyone' | 'roleId' | 'userId' | 'level'
>;

/** A holder row of an agent. */
export type AgentShareRow = Omit<ShareRow, 'level'> & {
  readonly agentId: string;
};

const holderColumns = {
  everyone: agentShares.everyone,
  roleId: agentShares.roleId,
  userId: agentShares.userId,
};

function ofSubject(subject: SharedSubject): SQL {
  if ('agentId' in subject) return eq(agentShares.agentId, subject.agentId);
  if ('documentId' in subject) {
    return eq(agentShares.documentId, subject.documentId);
  }
  if ('fileId' in subject) return eq(agentShares.fileId, subject.fileId);

  return eq(agentShares.projectId, subject.projectId);
}

/**
 * A holder row naming the viewer: himself, one of his roles, or "everyone" when his roles hold the built-in
 * "All users" (`IdentityRolesRepository.ofUser` decides who does).
 */
export function holdsViewer(
  db: Db,
  viewer: Pick<LibraryViewer, 'id' | 'roleIds'>,
): SQL {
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

/** Drizzle queries of `agent_shares`: who holds an agent, a document, a file or a project, and at what level. */
export class SharesRepository {
  constructor(private readonly db: Db) {}

  /** The holder rows of the agents, by the id of the holder row. */
  async ofAgents(agentIds: readonly string[]): Promise<AgentShareRow[]> {
    if (agentIds.length === 0) return [];

    return this.db.client
      .select({
        agentId: sql<string>`${agentShares.agentId}`,
        ...holderColumns,
      })
      .from(agentShares)
      .where(inArray(agentShares.agentId, [...agentIds]))
      .orderBy(asc(agentShares.id));
  }

  /** The holder rows of one subject. */
  holders(subject: SharedSubject): Promise<ShareRow[]> {
    return this.db.client
      .select({ ...holderColumns, level: agentShares.level })
      .from(agentShares)
      .where(ofSubject(subject))
      .orderBy(asc(agentShares.id));
  }

  /** The levels of the holder rows of the subject that name the viewer; none — it is not open to him. */
  async levelsOf(
    subject: SharedSubject,
    viewer: Pick<LibraryViewer, 'id' | 'roleIds'>,
  ): Promise<ItemLevel[]> {
    const rows = await this.db.client
      .select({ level: agentShares.level })
      .from(agentShares)
      .where(and(ofSubject(subject), holdsViewer(this.db, viewer)));

    return rows.map((row) => row.level);
  }

  /** Replaces the subject's holders. */
  async replace(
    subject: SharedSubject,
    { everyone, roles, users }: ItemAudienceBody,
  ): Promise<void> {
    await this.db.client.delete(agentShares).where(ofSubject(subject));

    const rows = [
      ...(everyone === null
        ? []
        : [{ ...subject, everyone: true, level: everyone }]),
      ...roles.map(({ id, level }) => ({ ...subject, roleId: id, level })),
      ...users.map(({ id, level }) => ({ ...subject, userId: id, level })),
    ];

    if (rows.length > 0) await this.db.client.insert(agentShares).values(rows);
  }
}
