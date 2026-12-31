import { z } from 'zod';

import {
  ChipRecordSchema,
  IdSchema,
  StartableKindSchema,
} from '../agents/library';

import { heldToCall } from './action-call';
import { SendRefusalSchema } from './notices';
import {
  ChatTextSchema,
  THREAD_TITLE_MAX_LENGTH,
  ThreadIdSchema,
} from './threads';

/**
 * The tasks API: what a user asks an agent to do, when it runs, the runs so far and the answer of the last one. Every
 * time field is an ISO string.
 */

/** Page size of GET /api/tracker/tasks/:id/runs. */
export const TRACKER_RUNS_PAGE_SIZE = 20;
/** Max length of an answer in the list of runs: the start of its first line. */
export const TRACKER_RUN_ANSWER_MAX_LENGTH = 200;
/** Max period of an `every_hours` rule: a year; a larger one would overflow the date of the next run. */
export const TRACKER_EVERY_HOURS_MAX = 8760;

/** The statuses a stored row of a task may have. */
export const TrackerTaskStatusSchema = z.enum([
  'todo',
  'in_progress',
  'in_review',
  'needs_decision',
  'done',
  'cancelled',
]);
export type TrackerTaskStatus = z.infer<typeof TrackerTaskStatusSchema>;

/** The priorities a stored row of a task may have. */
export const TrackerTaskPrioritySchema = z.enum([
  'none',
  'low',
  'medium',
  'high',
  'urgent',
]);

/** Who wrote a stored entry: the user or an agent. */
export const TrackerAuthorSchema = z.enum(['user', 'agent']);

/** The kind of a stored entry; `progress` is an entry of an activity of the assistant. */
export const TrackerEventKindSchema = z.enum(['comment', 'status', 'progress']);

/** The title of a task or of an activity. */
export const TrackerTitleSchema = z
  .string()
  .trim()
  .min(1)
  .max(THREAD_TITLE_MAX_LENGTH);

/**
 * What a run does without a person: `read` — changing calls are refused `unattended`; `full` — the changing kinds of
 * cards are sent without one, within the owner's rights.
 */
export const TrackerAccessSchema = z.enum(['read', 'full']);
export type TrackerAccess = z.infer<typeof TrackerAccessSchema>;

/** Local time of day `HH:MM` in the time zone of the rule. */
const LocalTimeSchema = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
/** Local day `YYYY-MM-DD`; the service checks that the calendar has it. */
const LocalDateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
/** ISO day of the week: 1 — Monday, 7 — Sunday. */
const IsoDaySchema = z.number().int().min(1).max(7);

/** When a task runs; date and time are local in the time zone beside the rule. */
export const TrackerRuleSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('once'),
    date: LocalDateSchema,
    time: LocalTimeSchema,
  }),
  z.object({ kind: z.literal('daily'), time: LocalTimeSchema }),
  z.object({
    kind: z.literal('weekdays'),
    days: z.array(IsoDaySchema).min(1).max(7),
    time: LocalTimeSchema,
  }),
  /** A run every `hours` hours from the moment the rule was saved. */
  z.object({
    kind: z.literal('every_hours'),
    hours: z.number().int().min(1).max(TRACKER_EVERY_HOURS_MAX),
  }),
]);
export type TrackerRule = z.infer<typeof TrackerRuleSchema>;

/** An IANA time zone name; the service checks that it exists. */
export const TrackerTimeZoneSchema = z.string().min(1).max(64);

/** The time of a task. */
export const TrackerWhenSchema = z.object({
  rule: TrackerRuleSchema,
  timeZone: TrackerTimeZoneSchema,
  /** The last day of the runs, inclusive, in `timeZone`; `null` — no end. */
  endDate: LocalDateSchema.nullable(),
});
export type TrackerWhen = z.infer<typeof TrackerWhenSchema>;

/**
 * What a task shows of its time and its last run: a card or a question waits for the user, the last run failed, the
 * agent works, the runs are paused, the next run is ahead, the last run is answered, or none of these.
 */
export const TrackerTaskStateSchema = z.enum([
  'waiting_for_you',
  'failed',
  'in_progress',
  'paused',
  'scheduled',
  'done',
  'not_scheduled',
]);
export type TrackerTaskState = z.infer<typeof TrackerTaskStateSchema>;

/** Query of GET /api/tracker/tasks and arguments of `list_tasks`: only tasks in `state`, only those with `q` in the title or the instruction. */
export const TrackerTaskListQuerySchema = z.object({
  state: TrackerTaskStateSchema.optional().describe('Only tasks in this state'),
  q: z
    .string()
    .trim()
    .max(THREAD_TITLE_MAX_LENGTH)
    .optional()
    .describe('Only tasks with this text in the title or the instruction'),
});
export type TrackerTaskListQuery = z.infer<typeof TrackerTaskListQuerySchema>;

const taskFields = {
  instruction: ChatTextSchema,
  /** The library agent of the chip; `null` — the chat agent. */
  agentId: IdSchema.nullable(),
};

/** The user agreed to `full` access. */
const ConsentSchema = z.boolean().optional();

/** Body of POST /api/tracker/tasks: `when: null` runs the task once now, a time creates it with its runs ahead. */
export const TrackerTaskCreateBodySchema = z.union([
  z.object({ ...taskFields, when: z.null() }),
  z.object({
    ...taskFields,
    when: TrackerWhenSchema,
    newChatPerRun: z.boolean().default(false),
    access: TrackerAccessSchema.default('read'),
    consent: ConsentSchema,
  }),
]);
export type TrackerTaskCreateBody = z.infer<typeof TrackerTaskCreateBodySchema>;

/** Body of PATCH /api/tracker/tasks/:id: a field left out keeps its value. */
export const TrackerTaskPatchBodySchema = z
  .object({
    title: TrackerTitleSchema,
    ...taskFields,
    when: TrackerWhenSchema,
    newChatPerRun: z.boolean(),
    access: TrackerAccessSchema,
    paused: z.boolean(),
    /** The runs leave the chosen chat for the task's own one. */
    conversationId: z.null(),
  })
  .partial()
  .refine((patch) => Object.keys(patch).length > 0, {
    message: 'at least one field is required',
  })
  .and(z.object({ consent: ConsentSchema }));
export type TrackerTaskPatchBody = z.infer<typeof TrackerTaskPatchBodySchema>;

/** Response of POST /api/tracker/tasks/next-run: the nearest run of the body's time. */
export const TrackerNextRunResponseSchema = z.object({
  nextRunAt: z.iso.datetime(),
});
export type TrackerNextRunResponse = z.infer<
  typeof TrackerNextRunResponseSchema
>;

/** The task that opened a conversation, with its title now; `null` — none did. */
export const ConversationTrackerTaskSchema = z
  .object({ id: IdSchema, title: z.string().min(1) })
  .nullable();

/** The tasks and activities that wrote or write into a conversation, with their titles now. */
export const ConversationTrackerTasksSchema = z.array(
  z.object({
    id: IdSchema,
    title: z.string().min(1),
    ledBy: z.enum(['user', 'assistant']),
  }),
);

/** A chat as a task names it; one of a project closed to the user reads as deleted, without its id and title. */
const TrackerChatSchema = z.discriminatedUnion('deleted', [
  z.object({
    deleted: z.literal(false),
    id: ThreadIdSchema,
    title: z.string(),
  }),
  z.object({
    deleted: z.literal(true),
    id: ThreadIdSchema.nullable(),
    title: z.string().nullable(),
  }),
]);
export type TrackerChat = z.infer<typeof TrackerChatSchema>;

/** A row of the list. */
export const TrackerTaskSummarySchema = z.object({
  id: IdSchema,
  title: z.string().min(1),
  state: TrackerTaskStateSchema,
  /** `null` — it ran once at its creation. */
  when: TrackerWhenSchema.nullable(),
  /** `null` while paused and when no run is ahead. */
  nextRunAt: z.iso.datetime().nullable(),
  /** Told apart from `state`: a run started before the pause may still work. */
  paused: z.boolean(),
  /** `null` — the chat agent. */
  agent: ChipRecordSchema.extend({ kind: StartableKindSchema }).nullable(),
  /**
   * The chat the runs write to; `own` — a run opened it, otherwise the user chose it. `null` until the first run opens
   * one and with a new chat for each run.
   */
  conversation: TrackerChatSchema.and(
    z.object({ own: z.boolean() }),
  ).nullable(),
  /** The answer of the last run is not read. */
  unread: z.boolean(),
  /** Why the last run was refused; `null` — it was not. */
  lastRefusal: SendRefusalSchema.nullable(),
});
export type TrackerTaskSummary = z.infer<typeof TrackerTaskSummarySchema>;

/** Response of GET /api/tracker/tasks, recently changed first. */
export const TrackerTaskListResponseSchema = z.array(TrackerTaskSummarySchema);
export type TrackerTaskListResponse = z.infer<
  typeof TrackerTaskListResponseSchema
>;

/** One run of a task and how it ended. */
export const TrackerRunSchema = z.object({
  id: IdSchema,
  at: z.iso.datetime(),
  /** The chat the instruction went to; `null` when the run was refused. */
  conversation: TrackerChatSchema.nullable(),
  /** Why the chat did not take the instruction; `null` — it did. */
  refusal: SendRefusalSchema.nullable(),
  /** Why the work of a run without an answer failed; `null` — it did not. */
  failure: z.string().nullable(),
  /** The message that answers the run: its whole text in `lastRun`, the start of its first line in the list of runs. */
  answer: z
    .object({ seq: z.number().int().nonnegative(), text: z.string() })
    .nullable(),
  /** The answer is not read in its chat. */
  unread: z.boolean(),
});
export type TrackerRun = z.infer<typeof TrackerRunSchema>;

/** A task's screen. */
export const TrackerTaskViewSchema = TrackerTaskSummarySchema.extend({
  instruction: z.string(),
  newChatPerRun: z.boolean(),
  access: TrackerAccessSchema,
  lastRun: TrackerRunSchema.nullable(),
});
export type TrackerTaskView = z.infer<typeof TrackerTaskViewSchema>;

/** Query of GET /api/tracker/tasks/:id/runs; `cursor` is opaque: pass `nextCursor` of the previous page. */
export const TrackerRunsQuerySchema = z.object({
  cursor: z.string().min(1).max(512).optional(),
});
export type TrackerRunsQuery = z.infer<typeof TrackerRunsQuerySchema>;

/** Response of GET /api/tracker/tasks/:id/runs: the latest first. */
export const TrackerRunsPageSchema = z.object({
  runs: z.array(TrackerRunSchema).max(TRACKER_RUNS_PAGE_SIZE),
  nextCursor: z.string().min(1).nullable(),
});
export type TrackerRunsPage = z.infer<typeof TrackerRunsPageSchema>;

/** Why a time is refused; `past` — it has no run ahead, because of its end date too. */
export const TrackerTimeInvalidReasonSchema = z.enum([
  'unknown_time_zone',
  'no_such_date',
  'past',
]);
export type TrackerTimeInvalidReason = z.infer<
  typeof TrackerTimeInvalidReasonSchema
>;

/** Machine-readable error codes of the tasks API; `TRACKER_TIME_INVALID` carries its reason in `reason`. */
export const TrackerErrorCodeSchema = z.enum([
  'TRACKER_TASK_NOT_FOUND',
  'TRACKER_TIME_INVALID',
  'TRACKER_CONSENT_REQUIRED',
  'RECORD_NOT_FOUND',
  'INVALID_CURSOR',
  'VALIDATION_FAILED',
]);
export type TrackerErrorCode = z.infer<typeof TrackerErrorCodeSchema>;

// ---------------------------------------------------------------------------------------------------
// Tasks in words

/** The chat agent's tool that reads the user's tasks. */
export const LIST_TASKS_TOOL = 'list_tasks';
/** The chat agent's tool that creates, changes, pauses, resumes or deletes a task of the user. */
export const MANAGE_TASK_TOOL = 'manage_task';

/** Where the runs of a task made in words write: its own chat, a new one each time or the chat of the call. */
const TaskChatSchema = z.enum(['own', 'new_each_run', 'this_conversation']);
export type TaskChat = z.infer<typeof TaskChatSchema>;

const taskToolFields = {
  title: TrackerTitleSchema.optional().describe(
    "Required for create: a short name in the user's language",
  ),
  instruction: ChatTextSchema.optional().describe(
    'Required for create: what the agent must do in each run, clear without this chat',
  ),
  agentId: IdSchema.nullable()
    .optional()
    .describe(
      'The library agent that does the task; null or left out on create: the chat agent',
    ),
  rule: TrackerRuleSchema.optional().describe(
    'When it runs; left out on create: once, now',
  ),
  endDate: LocalDateSchema.nullable()
    .optional()
    .describe('The last day of the runs; null: no end'),
  timeZone: TrackerTimeZoneSchema.optional().describe(
    'IANA time zone; only when the user named one',
  ),
  chat: TaskChatSchema.optional().describe(
    'Where the runs write: own (default) is one chat of the task, new_each_run a new chat each time, this_conversation this chat',
  ),
};

/** One call of `manage_task`, by its action. */
export const TaskCallSchema = z.discriminatedUnion('action', [
  z.strictObject({
    action: z.literal('create'),
    ...taskToolFields,
    title: TrackerTitleSchema,
    instruction: ChatTextSchema,
  }),
  z.strictObject({
    action: z.literal('change'),
    taskId: z.string(),
    ...taskToolFields,
  }),
  z.strictObject({
    action: z.enum(['pause', 'resume', 'delete']),
    taskId: z.string(),
  }),
]);
export type TaskCall = z.infer<typeof TaskCallSchema>;

/** Arguments of `manage_task` as the model reads them: one flat object, held to the call of its action. */
export const TaskToolArgsSchema = z
  .object({
    action: z.enum(['create', 'change', 'pause', 'resume', 'delete']),
    taskId: z
      .string()
      .optional()
      .describe('Required for every action but create: the id from list_tasks'),
    ...taskToolFields,
  })
  .superRefine(heldToCall(TaskCallSchema));
export type TaskToolArgs = z.infer<typeof TaskToolArgsSchema>;

/** The second line of the result of `manage_task`, by the action done. */
export const TASK_DONE_LINE = {
  create: 'Created',
  change: 'Changed',
  pause: 'Paused',
  resume: 'Resumed',
  delete: 'Deleted',
} as const satisfies Record<TaskCall['action'], string>;

/** The third line of the result of `manage_task` when the change took full access away. */
export const TASK_ACCESS_DROPPED_LINE = 'Access: full -> read';

/** The first line of the result of `manage_task`. */
export const taskLine = ({
  id,
  title,
}: Pick<TrackerTaskSummary, 'id' | 'title'>): string => `Task ${id}: ${title}`;

/** `content` of the confirmation card that deletes a task or an activity. */
export const TrackerDeletionContentSchema = z.object({
  title: z.string().min(1),
});
export type TrackerDeletionContent = z.infer<
  typeof TrackerDeletionContentSchema
>;
