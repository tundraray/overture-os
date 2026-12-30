import {
  ItemAudienceSchema,
  ProjectListResponseSchema,
  ProjectSchema,
  ProjectViewSchema,
  type ItemAudience,
  type ItemAudienceBody,
  type Project,
  type ProjectPreferences,
  type ProjectView,
} from '@overture-os/contracts';

import { apiRequest } from './api-request';

export const projectApiPath = (id: string): string =>
  `/api/projects/${encodeURIComponent(id)}`;

/** The project as its owner reads it: with the colleagues it is open to. */
const OwnProjectSchema = ProjectViewSchema.required({ shares: true });

/** The projects the user sees; a missing and a closed one answer the same 404. */
export const projectsApi = {
  /** Every project, by name. */
  list: async (): Promise<Project[]> =>
    (
      await apiRequest({
        path: '/api/projects',
        schema: ProjectListResponseSchema,
      })
    ).projects,
  create: (name: string): Promise<Project> =>
    apiRequest({
      path: '/api/projects',
      method: 'POST',
      body: { name },
      schema: ProjectSchema,
    }),
  get: (id: string): Promise<ProjectView> =>
    apiRequest({
      path: projectApiPath(id),
      schema: ProjectViewSchema,
    }),
  rename: (id: string, name: string): Promise<Project> =>
    apiRequest({
      path: projectApiPath(id),
      method: 'PATCH',
      body: { name },
      schema: ProjectSchema,
    }),
  /** The whole set of the settings the user keeps the same on his computers. */
  savePreferences: (
    id: string,
    preferences: ProjectPreferences,
  ): Promise<void> =>
    apiRequest({
      path: `${projectApiPath(id)}/preferences`,
      method: 'PUT',
      body: preferences,
    }),
  /** Who the project is open to; only its owner reads and changes it. */
  shares: async (id: string): Promise<ItemAudience> =>
    (await apiRequest({ path: projectApiPath(id), schema: OwnProjectSchema }))
      .shares,
  saveShares: (id: string, body: ItemAudienceBody): Promise<ItemAudience> =>
    apiRequest({
      path: `${projectApiPath(id)}/shares`,
      method: 'PUT',
      body,
      schema: ItemAudienceSchema,
    }),
};
