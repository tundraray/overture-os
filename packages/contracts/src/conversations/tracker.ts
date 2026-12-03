import { z } from 'zod';

import { LanguageSchema } from '../access/identity';
import { ONE_LINE } from '../agents/library';
import {
  ConversationStateSchema,
  THREAD_TITLE_MAX_LENGTH,
  ThreadIdSchema,
} from './threads';

/**
 * The task tracker API (task-tracker design-server.md, Contract Definitions): an employee's own tasks,
 * their feed of comments and status changes, and the conversations their delegations opened. Every time field is
 * an ISO string.
 */

/** Max length of a task's description. */
export const TRACKER_DESCRIPTION_MAX_LENGTH = 6000;
/** Max length of a comment, of a delegation's note and of a `tracker_report` comment. */
export const TRACKER_COMMENT_MAX_LENGTH = 4000;
/** Max length of a label after its edge spaces are trimmed (tracker-extras design-server.md, «Метка»). */
export const TRACKER_LABEL_MAX_LENGTH = 50;
/** Max number of a task's labels after duplicates are dropped. */
export const TRACKER_LABELS_MAX = 20;

/** The status of a task. */
export const TrackerTaskStatusSchema = z.enum([
  'todo',
  'in_progress',
  'in_review',
  'needs_decision',
  'done',
  'cancelled',
]);
export type TrackerTaskStatus = z.infer<typeof TrackerTaskStatusSchema>;

/** The priority of a task, lowest first; a new task is `none`. */
export const TrackerTaskPrioritySchema = z.enum([
  'none',
  'low',
  'medium',
  'high',
  'urgent',
]);
export type TrackerTaskPriority = z.infer<typeof TrackerTaskPrioritySchema>;

/**
 * A label: trimmed and lower-cased, so case and edge spaces never make a second label (KD-7). The same schema reads a
 * patch's labels and the list's filter, so a stored label and a filter compare as equal strings. No line break or
 * other control character: the labels are written into the text a delegation starts with, where one would fake a line.
 */
export const TrackerLabelSchema = z
  .string()
  .trim()
  .min(1)
  .max(TRACKER_LABEL_MAX_LENGTH)
  .regex(ONE_LINE, { message: 'forbidden characters' })
  .toLowerCase();

/** A task's labels in the order they were added: duplicates after normalization go, the first one stays in place. */
export const TrackerLabelsSchema = z
  .array(TrackerLabelSchema)
  .transform((labels) => [...new Set(labels)])
  .refine((labels) => labels.length <= TRACKER_LABELS_MAX, {
    message: `at most ${TRACKER_LABELS_MAX} labels`,
  });

/** A due date: a calendar day `YYYY-MM-DD`, without time or time zone. */
const DueDateSchema = z.iso.date();

/** Who wrote a feed entry: the employee, or the chat of a task's conversation. */
export const TrackerAuthorSchema = z.enum(['employee', 'agent']);
export type TrackerAuthor = z.infer<typeof TrackerAuthorSchema>;

/** The kind of a stored feed entry; `created` and `delegated` are built from the task and its links. */
export const TrackerEventKindSchema = z.enum(['comment', 'status']);
export type TrackerEventKind = z.infer<typeof TrackerEventKindSchema>;

/** A task's title: it becomes the title of the conversations its delegations open. */
const TitleSchema = z.string().trim().min(1).max(THREAD_TITLE_MAX_LENGTH);
const DescriptionSchema = z.string().max(TRACKER_DESCRIPTION_MAX_LENGTH);
/** The text of a comment and of a delegation's note. */
const CommentTextSchema = z
  .string()
  .trim()
  .min(1)
  .max(TRACKER_COMMENT_MAX_LENGTH);

/** The order of the list: recently changed, nearest due date (none last) or highest priority first. */
export const TrackerTaskSortSchema = z.enum([
  'updated',
  'due_date',
  'priority',
]);
export type TrackerTaskSort = z.infer<typeof TrackerTaskSortSchema>;

/**
 * Query of GET /api/tracker/tasks. `status`: without it every task but `done` and `cancelled`, `all` — every status.
 * `label`: only tasks with this label, read by the label schema. `sort`: `updated` by default; ties go recently
 * changed first.
 */
export const TrackerTaskListQuerySchema = z.object({
  status: z.union([TrackerTaskStatusSchema, z.literal('all')]).optional(),
  label: TrackerLabelSchema.optional(),
  sort: TrackerTaskSortSchema.default('updated'),
});
export type TrackerTaskListQuery = z.infer<typeof TrackerTaskListQuerySchema>;

/**
 * Body of POST /api/tracker/tasks: the task is created `todo`. `parentId` — the task it is a subtask of; not checked
 * as a UUID here: a malformed id answers as a missing task. Bounded by a UUID's length, since it is logged.
 */
export const TrackerTaskCreateBodySchema = z.object({
  title: TitleSchema,
  description: DescriptionSchema.default(''),
  parentId: z.string().max(36).optional(),
});
export type TrackerTaskCreateBody = z.infer<typeof TrackerTaskCreateBodySchema>;

/** Body of PATCH /api/tracker/tasks/:id: at least one field. */
export const TrackerTaskPatchBodySchema = z
  .object({
    title: TitleSchema.optional(),
    description: DescriptionSchema.optional(),
    status: TrackerTaskStatusSchema.optional(),
    priority: TrackerTaskPrioritySchema.optional(),
    /** `null` removes the due date. */
    dueDate: DueDateSchema.nullable().optional(),
    /** Replaces the whole list; empty removes every label. */
    labels: TrackerLabelsSchema.optional(),
  })
  .refine(
    (body) =>
      body.title !== undefined ||
      body.description !== undefined ||
      body.status !== undefined ||
      body.priority !== undefined ||
      body.dueDate !== undefined ||
      body.labels !== undefined,
    {
      message:
        'at least one of title, description, status, priority, dueDate, labels is required',
    },
  );
export type TrackerTaskPatchBody = z.infer<typeof TrackerTaskPatchBodySchema>;

/** Body of POST /api/tracker/tasks/:id/comments; `forward` — send it to the task's live conversation too. */
export const TrackerCommentBodySchema = z.object({
  text: CommentTextSchema,
  forward: z.boolean(),
});
export type TrackerCommentBody = z.infer<typeof TrackerCommentBodySchema>;

/**
 * Body of POST /api/tracker/tasks/:id/delegations. `agentId` — an agent or a deep agent of the «+» menu, `null` —
 * the chat agent; not checked as a UUID here: the chip rule answers any id it cannot start as a missing record.
 */
export const TrackerDelegationBodySchema = z.object({
  agentId: z.string().min(1).nullable(),
  note: CommentTextSchema.optional(),
  /** The language of the start message. */
  language: LanguageSchema,
});
export type TrackerDelegationBody = z.infer<typeof TrackerDelegationBodySchema>;

/** The task of a conversation in its view (`ConversationView.trackerTask`): its id and current title. */
export const ConversationTrackerTaskSchema = z
  .object({ id: z.string().min(1), title: z.string().min(1) })
  .nullable();
export type ConversationTrackerTask = z.infer<
  typeof ConversationTrackerTaskSchema
>;

/**
 * A task's subtasks, every one counted whatever the list's filter: `done` — those in `done`, `total` — those not in
 * `cancelled`. Both 0 for a subtask and for a task without subtasks.
 */
export const TrackerSubtaskCountsSchema = z.object({
  done: z.number().int().nonnegative(),
  total: z.number().int().nonnegative(),
});
export type TrackerSubtaskCounts = z.infer<typeof TrackerSubtaskCountsSchema>;

/**
 * A row of the list, a task or a subtask. `state` — the state of the task's live conversations that needs the
 * employee first.
 */
export const TrackerTaskSummarySchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  status: TrackerTaskStatusSchema,
  priority: TrackerTaskPrioritySchema,
  /** `null` — no due date. */
  dueDate: DueDateSchema.nullable(),
  /** In the order they were added. */
  labels: z.array(z.string().min(1)),
  /** The task this one is a subtask of, even when the list's filter hides it; `null` for a top-level task. */
  parent: ConversationTrackerTaskSchema,
  subtaskCounts: TrackerSubtaskCountsSchema,
  updatedAt: z.iso.datetime(),
  state: ConversationStateSchema.nullable(),
});
export type TrackerTaskSummary = z.infer<typeof TrackerTaskSummarySchema>;

/** Response of GET /api/tracker/tasks, in the order of `sort`. */
export const TrackerTaskListResponseSchema = z.object({
  tasks: z.array(TrackerTaskSummarySchema),
});
export type TrackerTaskListResponse = z.infer<
  typeof TrackerTaskListResponseSchema
>;

/** One conversation of a task, deleted ones too. */
export const TrackerTaskConversationSchema = z.object({
  id: ThreadIdSchema,
  /** The conversation's title now. */
  title: z.string(),
  /** The agent of the delegation: `null` — the chat agent; `id` is `null` once its row is gone. */
  agent: z
    .object({ id: z.string().min(1).nullable(), name: z.string().min(1) })
    .nullable(),
  delegatedAt: z.iso.datetime(),
  /** Deleted by the employee: then `state` is `null`. */
  deleted: z.boolean(),
  state: ConversationStateSchema.nullable(),
});
export type TrackerTaskConversation = z.infer<
  typeof TrackerTaskConversationSchema
>;

/** One entry of a task's feed. */
export const TrackerFeedItemSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('created'), at: z.iso.datetime() }),
  z.object({
    kind: z.literal('delegated'),
    at: z.iso.datetime(),
    conversationId: ThreadIdSchema,
  }),
  /**
   * An agent's comment names the conversation it came from; an employee's — the conversation it was sent to, or
   * `null`.
   */
  z.object({
    kind: z.literal('comment'),
    at: z.iso.datetime(),
    id: z.string().min(1),
    author: TrackerAuthorSchema,
    text: z.string().min(1),
    conversationId: ThreadIdSchema.nullable(),
  }),
  z.object({
    kind: z.literal('status'),
    at: z.iso.datetime(),
    status: TrackerTaskStatusSchema,
    author: TrackerAuthorSchema,
    conversationId: ThreadIdSchema.nullable(),
  }),
]);
export type TrackerFeedItem = z.infer<typeof TrackerFeedItemSchema>;

/** A task's screen. */
export const TrackerTaskViewSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  description: z.string(),
  status: TrackerTaskStatusSchema,
  priority: TrackerTaskPrioritySchema,
  /** `null` — no due date. */
  dueDate: DueDateSchema.nullable(),
  /** In the order they were added. */
  labels: z.array(z.string().min(1)),
  /** The task this one is a subtask of; `null` for a top-level task. */
  parent: ConversationTrackerTaskSchema,
  subtaskCounts: TrackerSubtaskCountsSchema,
  /** Subtasks of every status, oldest first, each with the state of its live conversations; empty for a subtask. */
  subtasks: z.array(TrackerTaskSummarySchema),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
  /** The latest delegation first. */
  conversations: z.array(TrackerTaskConversationSchema),
  /** Oldest first. */
  feed: z.array(TrackerFeedItemSchema),
  /** Where a forwarded comment goes: the live conversation delegated last; `null` — none is live. */
  forwardTo: z
    .object({ conversationId: ThreadIdSchema, title: z.string() })
    .nullable(),
});
export type TrackerTaskView = z.infer<typeof TrackerTaskViewSchema>;

/** Response of POST /api/tracker/tasks/:id/delegations. */
export const TrackerDelegationResponseSchema = z.object({
  conversationId: ThreadIdSchema,
  task: TrackerTaskViewSchema,
});
export type TrackerDelegationResponse = z.infer<
  typeof TrackerDelegationResponseSchema
>;

/** The tool of a task conversation's chat that reports on its task (task-tracker KD-4). */
export const TRACKER_REPORT_TOOL = 'tracker_report';

/** The statuses `tracker_report` may set (Invariant 1). */
export const TrackerReportStatusSchema = TrackerTaskStatusSchema.extract([
  'in_review',
  'needs_decision',
]);
export type TrackerReportStatus = z.infer<typeof TrackerReportStatusSchema>;

/**
 * Arguments of `tracker_report` (Contract Definitions, tool `tracker_report`): a comment, a status or both.
 * No task id: the task is the one the caller's conversation is linked to (AC-07.2).
 */
export const TrackerReportArgsSchema = z
  .object({
    comment: CommentTextSchema.optional().describe(
      'What was done or found, for the employee to read on the task',
    ),
    status: TrackerReportStatusSchema.optional().describe(
      'in_review when the work is done; needs_decision when the employee must decide something',
    ),
  })
  .refine((args) => args.comment !== undefined || args.status !== undefined, {
    message: 'pass a comment, a status or both',
  });
export type TrackerReportArgs = z.infer<typeof TrackerReportArgsSchema>;

/** Machine-readable error codes of the tracker API. */
export const TrackerErrorCodeSchema = z.enum([
  'TRACKER_TASK_NOT_FOUND',
  'TRACKER_NO_CONVERSATION',
  'TRACKER_NESTED_SUBTASK',
  'VALIDATION_FAILED',
]);
export type TrackerErrorCode = z.infer<typeof TrackerErrorCodeSchema>;
