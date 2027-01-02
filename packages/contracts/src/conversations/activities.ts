import { z } from 'zod';

import { heldToCall } from './action-call';
import { SendRefusalSchema } from './notices';
import { ChatTextSchema } from './threads';
import {
  TrackerAccessSchema,
  TrackerTaskSummarySchema,
  TrackerTitleSchema,
  TrackerWhenSchema,
} from './tracker';

/**
 * The assistant's activities: the goals of a user it works on, each with its progress entries. The model writes them
 * with `manage_activity`; the routes only read. Every time field is an ISO string.
 */

/** Max length of a progress entry. */
const ACTIVITY_ENTRY_MAX_LENGTH = 1000;

export const ActivityStatusSchema = z.enum([
  'in_progress',
  'needs_decision',
  'done',
  'failed',
  'cancelled',
]);
export type ActivityStatus = z.infer<typeof ActivityStatusSchema>;

/** When an activity runs by itself, what its runs may do, and why the last one was refused. */
const ActivityTimeSchema = TrackerTaskSummarySchema.pick({
  nextRunAt: true,
  paused: true,
  lastRefusal: true,
}).extend({ when: TrackerWhenSchema, access: TrackerAccessSchema });

export type ActivityTime = z.infer<typeof ActivityTimeSchema>;

/** A row of the list. */
export const ActivitySummarySchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  /** The status shown: the stored one, or `needs_decision` while a card is open in the linked work. */
  status: ActivityStatusSchema,
  /** `null` — it does not run by itself. */
  time: ActivityTimeSchema.nullable(),
  /** The last change: an entry, a run or its answer. The list is ordered by it. */
  updatedAt: z.iso.datetime(),
  /** Its time is the time the entry was written. */
  lastEntry: z.object({ text: z.string(), at: z.iso.datetime() }),
});
export type ActivitySummary = z.infer<typeof ActivitySummarySchema>;

/** Response of GET /api/assistant/activities: every activity of the user, the last changed first. */
export const ActivityListSchema = z.object({
  activities: z.array(ActivitySummarySchema),
});
export type ActivityList = z.infer<typeof ActivityListSchema>;

/** What a progress entry links to. */
const ActivityLinkKindSchema = z.enum(['chat', 'agent', 'document', 'task']);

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

/**
 * An item of an activity's feed: a progress entry, the words of a turn about the activity — a message of the user or the
 * answer — or a run at its time.
 */
export const ActivityFeedItemSchema = z.discriminatedUnion('kind', [
  ActivityEntrySchema.extend({ kind: z.literal('entry') }),
  z.object({
    kind: z.literal('message'),
    seq: z.number().int().nonnegative(),
    at: z.iso.datetime(),
    author: z.enum(['user', 'assistant']),
    text: z.string(),
    fileNames: z.array(z.string()),
  }),
  z.object({
    kind: z.literal('run'),
    id: z.string().min(1),
    at: z.iso.datetime(),
    /** `null` — the run started. */
    refusal: SendRefusalSchema.nullable(),
  }),
]);
export type ActivityFeedItem = z.infer<typeof ActivityFeedItemSchema>;

/** Response of GET /api/assistant/activities/:id. */
export const ActivityViewSchema = ActivitySummarySchema.extend({
  goal: z.string(),
  /** The oldest first. */
  feed: z.array(ActivityFeedItemSchema),
});
export type ActivityView = z.infer<typeof ActivityViewSchema>;

/** The error of the activity routes: the activity is missing, another user's or a task of the user. */
export const ActivityErrorCodeSchema = z.enum(['ACTIVITY_NOT_FOUND']);
export type ActivityErrorCode = z.infer<typeof ActivityErrorCodeSchema>;

/** The assistant's tool that starts, updates and deletes its activities. */
export const MANAGE_ACTIVITY_TOOL = 'manage_activity';

const EntrySchema = z.string().trim().min(1).max(ACTIVITY_ENTRY_MAX_LENGTH);
const LinksSchema = z.array(z.string()).optional();

/** When the platform sends the goal into the conversation by itself. */
const timeFields = {
  rule: TrackerWhenSchema.shape.rule
    .nullable()
    .optional()
    .describe(
      'When the goal comes into this conversation by itself as a message; null removes the time',
    ),
  endDate: TrackerWhenSchema.shape.endDate
    .optional()
    .describe('The last day of the runs; null: no end'),
  timeZone: TrackerWhenSchema.shape.timeZone
    .optional()
    .describe('IANA time zone; only when the user named one'),
};

/** One call of `manage_activity`, by its action. */
export const ActivityCallSchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('start'),
    title: TrackerTitleSchema,
    goal: ChatTextSchema,
    entry: EntrySchema,
    status: ActivityStatusSchema.optional(),
    links: LinksSchema,
    ...timeFields,
  }),
  z.object({
    action: z.literal('update'),
    activity: z.string(),
    entry: EntrySchema,
    title: TrackerTitleSchema.optional(),
    goal: ChatTextSchema.optional(),
    status: ActivityStatusSchema.optional(),
    links: LinksSchema,
    ...timeFields,
    paused: z.boolean().optional(),
  }),
  z.object({ action: z.literal('delete'), activity: z.string() }),
]);
export type ActivityCall = z.infer<typeof ActivityCallSchema>;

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
    goal: ChatTextSchema.optional().describe(
      'Required for start: what the user wants to have in the end; with a rule, what to do each time',
    ),
    entry: EntrySchema.optional().describe(
      'Required for start and update: what happened, for the user to read',
    ),
    status: ActivityStatusSchema.optional().describe(
      'The new status; without it start gives in_progress and update keeps the status',
    ),
    links: LinksSchema.describe(
      'What the entry is about: the address or the id of a conversation, an agent or a task, the address or the number of a document',
    ),
    ...timeFields,
    paused: z
      .boolean()
      .optional()
      .describe('update: true stops the runs of its time, false resumes them'),
  })
  .superRefine(heldToCall(ActivityCallSchema));
export type ActivityToolArgs = z.infer<typeof ActivityToolArgsSchema>;
