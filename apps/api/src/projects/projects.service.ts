import { Injectable } from '@nestjs/common';

import type {
  ItemAudience,
  ItemAudienceBody,
  Project,
  ProjectListResponse,
  ProjectPreferences,
  ProjectView,
} from '@overture-os/contracts';
import {
  Db,
  ProjectsRepository,
  type ProjectPreferencesRow,
  type ProjectRow,
} from '@overture-os/db';

import { AuditLog } from '../audit/audit-log';
import { ConversationsService } from '../chat/threads/conversations.service';
import { httpError } from '../common/api-error';
import { isUuid } from '../common/is-uuid';
import { personName } from '../common/person-name';
import type { AuthUser } from '../identity/auth-user';
import { assertViewOnly, Audiences } from '../library/records/audiences';
import { SpaceService } from '../space/space.service';

const toProject = (row: ProjectRow): Project => ({
  id: row.id,
  name: row.name,
  owner: { id: row.ownerId, name: personName(row.ownerName, row.ownerEmail) },
});

/** The settings the user keeps: a column without a value is no field. */
const toPreferences = (
  row: ProjectPreferencesRow | undefined,
): ProjectPreferences => ({
  ...(row?.sidebarOpen == null ? {} : { sidebarOpen: row.sidebarOpen }),
  ...(row?.sidebarWidth == null ? {} : { sidebarWidth: row.sidebarWidth }),
});

/**
 * Projects: everyone who sees one reads it and keeps his own settings in it; its owner renames it and says who it is
 * open to. A project the user does not see answers as a missing one, 404 PROJECT_NOT_FOUND.
 */
@Injectable()
export class ProjectsService {
  constructor(
    private readonly db: Db,
    private readonly projects: ProjectsRepository,
    private readonly conversations: ConversationsService,
    private readonly space: SpaceService,
    private readonly audiences: Audiences,
    private readonly auditLog: AuditLog,
  ) {}

  async list(userId: string): Promise<ProjectListResponse> {
    const rows = await this.projects.list(userId);
    return { projects: rows.map(toProject) };
  }

  async create(
    owner: Pick<AuthUser, 'id' | 'name' | 'email'>,
    name: string,
  ): Promise<Project> {
    const id = await this.projects.create(owner.id, name);
    return {
      id,
      name,
      owner: { id: owner.id, name: personName(owner.name, owner.email) },
    };
  }

  /** The project with the user's settings, conversations and documents in it; only its owner learns who it is open to. */
  async view(projectId: string, userId: string): Promise<ProjectView> {
    const project = await this.seen(projectId, userId);

    const [preferences, threads, documents] = await Promise.all([
      this.projects.preferences(project.id, userId),
      this.conversations.ofProject(project.id, userId),
      this.space.projectDocuments(userId, project.id),
    ]);

    return {
      ...toProject(project),
      preferences: toPreferences(preferences),
      threads,
      documents,
      ...(project.ownerId === userId
        ? {
            shares: await this.audiences.named(
              await this.audiences.of({ projectId: project.id }),
            ),
          }
        : {}),
    };
  }

  async rename(
    projectId: string,
    userId: string,
    name: string,
  ): Promise<Project> {
    const project = await this.owned(projectId, userId);
    await this.projects.rename(project.id, name);
    return toProject({ ...project, name });
  }

  /** Replaces the holders of the project; the change and its audit event are one transaction. */
  async setShares(
    projectId: string,
    actor: Pick<AuthUser, 'id' | 'isAdmin'>,
    body: ItemAudienceBody,
  ): Promise<ItemAudience> {
    assertViewOnly(body);
    const project = await this.owned(projectId, actor.id);

    const after = await this.db.transaction(async () => {
      const circle = await this.audiences.replace({
        isAdmin: actor.isAdmin,
        subject: { projectId: project.id },
        body,
      });

      const sample = (holders: ItemAudienceBody) => ({
        name: project.name,
        ownerId: project.ownerId,
        ...holders,
      });

      await this.auditLog.record({
        kind: 'project_audience',
        actor: actor.id,
        objectType: 'project',
        objectId: project.id,
        before: sample(circle.before),
        after: sample(circle.after),
        outcome: 'ok',
      });

      return circle.after;
    });

    return this.audiences.named(after);
  }

  /** Replaces the whole set of the user's settings in the project; an empty set leaves no row. */
  async setPreferences(
    projectId: string,
    userId: string,
    preferences: ProjectPreferences,
  ): Promise<void> {
    const project = await this.seen(projectId, userId);
    if (
      preferences.sidebarOpen === undefined &&
      preferences.sidebarWidth === undefined
    ) {
      await this.projects.deletePreferences(project.id, userId);
    } else {
      await this.projects.writePreferences(project.id, userId, preferences);
    }
  }

  /** The project the user sees; a missing one and one closed to him are the same 404. */
  async seen(projectId: string, userId: string): Promise<ProjectRow> {
    const project = isUuid(projectId)
      ? await this.projects.find(projectId, userId)
      : undefined;

    if (project === undefined) throw httpError('PROJECT_NOT_FOUND');

    return project;
  }

  private async owned(projectId: string, userId: string): Promise<ProjectRow> {
    const project = await this.seen(projectId, userId);
    if (project.ownerId !== userId) throw httpError('ITEM_FORBIDDEN');

    return project;
  }
}
