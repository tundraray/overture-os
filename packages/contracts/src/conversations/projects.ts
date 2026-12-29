import { z } from 'zod';

import { ItemPersonSchema } from './items';
import { ItemAudienceSchema, SpaceDocumentSchema } from './space';
import { ThreadListItemSchema, ThreadTitleSchema } from './threads';

/** The width of the sidebar in pixels: what a user may set and what a project may keep for him. */
export const SIDEBAR_MIN_WIDTH = 240;
export const SIDEBAR_MAX_WIDTH = 460;

/** Body of POST /api/projects and PATCH /api/projects/:projectId: the name by the rule of a conversation title. */
export const ProjectNameRequestSchema = z.object({ name: ThreadTitleSchema });
export type ProjectNameRequest = z.infer<typeof ProjectNameRequestSchema>;

/** A project as a row of the list; the response of a create and of a rename. */
export const ProjectSchema = z.object({
  id: z.uuid(),
  name: z.string().min(1),
  owner: ItemPersonSchema,
});
export type Project = z.infer<typeof ProjectSchema>;

/** Response of GET /api/projects: every project the user sees. */
export const ProjectListResponseSchema = z.object({
  projects: z.array(ProjectSchema),
});
export type ProjectListResponse = z.infer<typeof ProjectListResponseSchema>;

/**
 * Body of PUT /api/projects/:projectId/preferences: the whole set of the settings the user keeps the same on his
 * computers in this project; an absent field is left to each computer.
 */
export const ProjectPreferencesSchema = z.strictObject({
  sidebarOpen: z.boolean().optional(),
  sidebarWidth: z
    .number()
    .int()
    .min(SIDEBAR_MIN_WIDTH)
    .max(SIDEBAR_MAX_WIDTH)
    .optional(),
});
export type ProjectPreferences = z.infer<typeof ProjectPreferencesSchema>;

/** Response of GET /api/projects/:projectId: the project as this user sees it. */
export const ProjectViewSchema = ProjectSchema.extend({
  preferences: ProjectPreferencesSchema,
  /** The user's conversations of the project outside the archive, last changed first. */
  threads: z.array(ThreadListItemSchema),
  /** The documents of the project the user may open, last changed first. */
  documents: z.array(SpaceDocumentSchema),
  /** Who the project is open to; only its owner gets the field. */
  shares: ItemAudienceSchema.optional(),
});
export type ProjectView = z.infer<typeof ProjectViewSchema>;
