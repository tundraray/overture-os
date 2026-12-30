import { z } from 'zod';

import { heldToCall } from './action-call';
import { TrackerTitleSchema } from './tracker';

/**
 * The assistant's activities: the goals of a user it works on, each with its progress entries. The model writes them
 * with `manage_activity`; the routes only read. Every time field is an ISO string.
 */

/** Max length of an activity's goal and of a progress entry. */
export const ACTIVITY_TEXT_MAX_LENGTH = 1000;

export const ActivityStatusSchema = z.enum([
  'in_progress',
  'needs_decision',
  'done',
  'failed',
  'cancelled',
]);
export type ActivityStatus = z.infer<typeof ActivityStatusSchema>;

/** A row of the list. */
export const ActivitySummarySchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  /** The status shown: the stored one, or `needs_decision` while a card is open in the linked work. */
  status: ActivityStatusSchema,
  /** The next run of a linked schedule while no linked agent works or waits for the user; `null` otherwise. */
  scheduledAt: z.iso.datetime().nullable(),
  /** Its time is the time of the activity's last change. */
  lastEntry: z.object({ text: z.string(), at: z.iso.datetime() }),
});
export type ActivitySummary = z.infer<typeof ActivitySummarySchema>;

/** Response of GET /api/assistant/activities: every activity of the user, the last changed first. */
export const ActivityListSchema = z.object({
  activities: z.array(ActivitySummarySchema),
});
export type ActivityList = z.infer<typeof ActivityListSchema>;

/** What a progress entry links to. */
export const ActivityLinkKindSchema = z.enum([
  'chat',
  'agent',
  'document',
  'task',
  'schedule',
]);
export type ActivityLinkKind = z.infer<typeof ActivityLinkKindSchema>;

/**
 * A link of an entry, its record looked up at every read: `open` — the user sees it; `deleted` — it is gone;
 * `unavailable` — it is there and closed to the user.
 */
export const ActivityLinkSchema = z.discriminatedUnion('state', [
  z.object({
    state: z.literal('open'),
    kind: ActivityLinkKindSchema,
    /** Empty while a conversation has no title. */
    title: z.string(),
    href: z.string().min(1),
  }),
  z.object({
    state: z.enum(['deleted', 'unavailable']),
    kind: ActivityLinkKindSchema,
  }),
]);
export type ActivityLink = z.infer<typeof ActivityLinkSchema>;

export const ActivityEntrySchema = z.object({
  id: z.string().min(1),
  at: z.iso.datetime(),
  text: z.string(),
  /** The status the entry changed the activity to; `null` — it changed none. */
  status: ActivityStatusSchema.nullable(),
  links: z.array(ActivityLinkSchema),
});
export type ActivityEntry = z.infer<typeof ActivityEntrySchema>;

/** Response of GET /api/assistant/activities/:id. */
export const ActivityViewSchema = ActivitySummarySchema.extend({
  goal: z.string(),
  /** The latest first. */
  entries: z.array(ActivityEntrySchema),
});
export type ActivityView = z.infer<typeof ActivityViewSchema>;

/** The error of the activity routes: the activity is missing, another user's or a task of the user. */
export const ActivityErrorCodeSchema = z.enum(['ACTIVITY_NOT_FOUND']);
export type ActivityErrorCode = z.infer<typeof ActivityErrorCodeSchema>;

/** The assistant's tool that starts, updates and deletes its activities. */
export const MANAGE_ACTIVITY_TOOL = 'manage_activity';

const TextSchema = z.string().trim().min(1).max(ACTIVITY_TEXT_MAX_LENGTH);
const LinksSchema = z.array(z.string()).optional();

/** One call of `manage_activity`, by its action. */
export const ActivityCallSchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('start'),
    title: TrackerTitleSchema,
    goal: TextSchema,
    entry: TextSchema,
    status: ActivityStatusSchema.optional(),
    links: LinksSchema,
  }),
  z.object({
    action: z.literal('update'),
    activity: z.string(),
    entry: TextSchema,
    title: TrackerTitleSchema.optional(),
    goal: TextSchema.optional(),
    status: ActivityStatusSchema.optional(),
    links: LinksSchema,
  }),
  z.object({ action: z.literal('delete'), activity: z.string() }),
]);
export type ActivityCall = z.infer<typeof ActivityCallSchema>;

/** `content` of the confirmation card of an activity's deletion. */
export const ActivityDeletionContentSchema = z.object({
  title: z.string().min(1),
});
export type ActivityDeletionContent = z.infer<
  typeof ActivityDeletionContentSchema
>;

/** Arguments of `manage_activity` as the model reads them: one flat object, held to the call of its action. */
export const ActivityToolArgsSchema = z
  .object({
    action: z.enum(['start', 'update', 'delete']),
    activity: z
      .string()
      .optional()
      .describe(
        'update and delete: the address of the activity, /chat/{id}?activity={id}',
      ),
    title: TrackerTitleSchema.optional().describe('Required for start'),
    goal: TextSchema.optional().describe(
      'Required for start: what the user wants to have in the end',
    ),
    entry: TextSchema.optional().describe(
      'Required for start and update: what happened, for the user to read',
    ),
    status: ActivityStatusSchema.optional().describe(
      'The new status; without it start gives in_progress and update keeps the status',
    ),
    links: LinksSchema.describe(
      'What the entry is about: the address or the id of a conversation, an agent, a task or a schedule, the address or the number of a document',
    ),
  })
  .superRefine(heldToCall(ActivityCallSchema));
export type ActivityToolArgs = z.infer<typeof ActivityToolArgsSchema>;
