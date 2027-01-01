import { and, asc, eq } from 'drizzle-orm';

import type { ProjectPreferences } from '@overture-os/contracts';

import type { Db } from '../db';
import { identityUsers, projectPreferences, projects } from '../schema';

import { seesProject } from './project-visibility';

/** A project with its owner. */
export interface ProjectRow {
  readonly id: string;
  readonly name: string;
  readonly ownerId: string;
  readonly ownerName: string;
  readonly ownerEmail: string;
}

/** A user's settings in a project; null — each of his computers has its own value. */
export type ProjectPreferencesRow = Pick<
  typeof projectPreferences.$inferSelect,
  'sidebarOpen' | 'sidebarWidth'
>;

const ofUser = (projectId: string, userId: string) =>
  and(
    eq(projectPreferences.projectId, projectId),
    eq(projectPreferences.userId, userId),
  );

/**
 * Drizzle queries of `projects` and `project_preferences`. A read goes by the user who looks, so a project closed to him
 * is as absent as a missing one.
 */
export class ProjectsRepository {
  constructor(private readonly db: Db) {}

  /** Every project the user sees, by name. */
  list(userId: string): Promise<ProjectRow[]> {
    return this.visible(userId).orderBy(asc(projects.name), asc(projects.id));
  }

  /** The project; `undefined` for a missing one and for one the user does not see. */
  async find(
    projectId: string,
    userId: string,
  ): Promise<ProjectRow | undefined> {
    const [row] = await this.visible(userId, projectId);
    return row;
  }

  /** A new project of the owner; answers its id. */
  async create(ownerId: string, name: string): Promise<string> {
    const [row] = await this.db.client
      .insert(projects)
      .values({ ownerId, name })
      .returning({ id: projects.id });

    if (row === undefined) throw new Error('Project insert returned no row');

    return row.id;
  }

  async rename(projectId: string, name: string): Promise<void> {
    await this.db.client
      .update(projects)
      .set({ name })
      .where(eq(projects.id, projectId));
  }

  /** The user's settings in the project; `undefined` — he keeps none. */
  async preferences(
    projectId: string,
    userId: string,
  ): Promise<ProjectPreferencesRow | undefined> {
    const [row] = await this.db.client
      .select({
        sidebarOpen: projectPreferences.sidebarOpen,
        sidebarWidth: projectPreferences.sidebarWidth,
      })
      .from(projectPreferences)
      .where(ofUser(projectId, userId));

    return row;
  }

  /** Writes the whole set of the user's settings in the project; an absent one becomes null. */
  async writePreferences(
    projectId: string,
    userId: string,
    { sidebarOpen, sidebarWidth }: ProjectPreferences,
  ): Promise<void> {
    const values = {
      sidebarOpen: sidebarOpen ?? null,
      sidebarWidth: sidebarWidth ?? null,
    };

    await this.db.client
      .insert(projectPreferences)
      .values({ projectId, userId, ...values })
      .onConflictDoUpdate({
        target: [projectPreferences.userId, projectPreferences.projectId],
        set: values,
      });
  }

  async deletePreferences(projectId: string, userId: string): Promise<void> {
    await this.db.client
      .delete(projectPreferences)
      .where(ofUser(projectId, userId));
  }

  /** The projects the user sees with their owners; only the given one when `projectId` is set. */
  private visible(userId: string, projectId?: string) {
    return this.db.client
      .select({
        id: projects.id,
        name: projects.name,
        ownerId: projects.ownerId,
        ownerName: identityUsers.name,
        ownerEmail: identityUsers.email,
      })
      .from(projects)
      .innerJoin(identityUsers, eq(identityUsers.id, projects.ownerId))
      .where(
        and(
          projectId === undefined ? undefined : eq(projects.id, projectId),
          seesProject(projects.id, userId),
        ),
      );
  }
}
