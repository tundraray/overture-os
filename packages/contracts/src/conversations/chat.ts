import { z } from 'zod';

import {
  AGENTS_TOOL_CONFIRMATION,
  AgentStatusSchema,
  GrantedToolSchema,
  type HistoryEntryKind,
  type HistoryEvent,
  HistoryEventSchema,
  RefusalDetailSchema,
  RunInterruptionSchema,
  ToolCallStateSchema,
  ToolOutcomeSchema,
  ToolInterruptionSchema,
  ToolRefusalReasonSchema,
} from '../agents/agents';
import {
  AgentContentSchema,
  type ChipRecord,
  ChipRecordSchema,
  DeepAgentContentSchema,
  IdSchema,
  INSTRUCTIONS_MAX_LENGTH,
  RecordKindSchema,
  StartableKindSchema,
  VersionSchema,
} from '../agents/library';
import { SessionTaskStatusSchema, TaskStatusSchema } from '../agents/runtime';
import { AppRefSchema } from './apps';
import {
  CliChoiceSchema,
  CliFailureDetailShape,
  CliPermissionSchema,
  CliPlanSchema,
  CliViewSchema,
} from './cli';
import { FormAnswersSchema, FormSchema, FormViolationSchema } from './form';
import {
  ApiErrorSchema,
  DocumentRefSchema,
  ThreadSummarySchema,
} from './threads';
import { FileSummarySchema } from './files';
import { NoticeSchema, SendRefusalSchema } from './notices';
import { ScreenSchema } from './screen';
import {
  ConversationTrackerTaskSchema,
  TrackerTaskStatusSchema,
} from './tracker';
import {
  TestRunSummarySchema,
  TRAINER_OFFER_CONFIRMATION,
  TRAINER_PLAN_CONFIRMATION,
  TrainerClosedReasonSchema,
  TrainingRoundSchema,
} from '../agents/training';
import { ModelChoiceSchema, ReasoningLevelSchema } from '../access/access';
import { McpTokenSchema } from '../access/mcp';

/**
 * The chat API of the agent platform (design-chat.md, Contract Definitions): conversations, agents,
 * decisions, spend and the live stream. Every time field is an ISO string: bodies are JSON.
 */

/** Max length of a chat message after trimming. */
export const CHAT_MESSAGE_MAX_LENGTH = 20000;
/** Max number of history entries in one window or page (live-feed KD-5). */
export const HISTORY_PAGE_SIZE = 100;

/** Decision kind of a deep agent's brief (deep-agents design-agent-types.md, «`start_deep_agent`»). */
export const AGENTS_BRIEF_CONFIRMATION = 'agents.brief';
/** Decision kind of a record tool's card: create, edit or delete a library record (KD-3). */
export const LIBRARY_RECORD_CONFIRMATION = 'library.record';
/** Decision kind of an `ask_user` card: the user fills the agent's form (chat-forms KD-1); its content is a `Form`. */
export const AGENTS_QUESTION_CONFIRMATION = 'agents.question';
/**
 * Decision kind of an MCP server's request for data in the middle of a tool call (chat-forms KD-4): its content is a
 * `Form`; the server gets `accept` with the answers, `decline` on «Не отправлять», `cancel` when the call ends first.
 */
export const AGENTS_ELICITATION_CONFIRMATION = 'agents.elicitation';
/**
 * Decision kind of a `connect_server` card: the user connects his own account on a server (personal-token KD-3);
 * its resolution is only `approve`, the token goes in the decision's body and never into the card.
 */
export const AGENTS_CONNECT_CONFIRMATION = 'agents.connect';
/** Decision kind of a `set_personal_instructions` card: the user edits and saves his text (agent-guidance KD-8). */
export const IDENTITY_INSTRUCTIONS_CONFIRMATION = 'identity.instructions';
/** Decision kind of a `propose_steps` card: the user approves the order of steps (turn-context KD-4). */
export const AGENTS_ACTION_PLAN_CONFIRMATION = 'agents.action_plan';
/** Decision kind of a CLI's request to do something on the user's computer. */
export const AGENTS_CLI_PERMISSION_CONFIRMATION = 'agents.cli_permission';
/** Decision kind of a CLI's plan. */
export const AGENTS_CLI_PLAN_CONFIRMATION = 'agents.cli_plan';

/** Bounds of an order of steps (turn-context design-server.md, «Карточка `agents.action_plan`»). */
export const ACTION_PLAN_STEPS_MIN = 1;
export const ACTION_PLAN_STEPS_MAX = 20;

/**
 * Arguments of `propose_steps` and the content of its `agents.action_plan` card: the steps of the order of actions,
 * in order.
 */
export const ProposeStepsArgsSchema = z.object({
  steps: z
    .array(z.string().trim().min(1).describe('One step, a short sentence'))
    .min(ACTION_PLAN_STEPS_MIN)
    .max(ACTION_PLAN_STEPS_MAX)
    .describe('The steps you will take, in order'),
});
export type ProposeStepsArgs = z.infer<typeof ProposeStepsArgsSchema>;

/**
 * Arguments of `set_personal_instructions` and the content of its `identity.instructions` card: the whole new
 * text; an empty text removes the instruction (agent-guidance KD-8).
 */
export const SetPersonalInstructionsArgsSchema = z.object({
  text: z
    .string()
    .max(INSTRUCTIONS_MAX_LENGTH)
    .describe(
      'The whole new text of the instruction, the lines to keep included; empty removes it',
    ),
});
export type SetPersonalInstructionsArgs = z.infer<
  typeof SetPersonalInstructionsArgsSchema
>;

/** The text of a chat message: also a schedule's instruction, which is sent as one. */
export const ChatTextSchema = z
  .string()
  .trim()
  .min(1)
  .max(CHAT_MESSAGE_MAX_LENGTH);
/** The text of a message that may carry files instead (conversation-files DC-3): it may be empty. */
const MessageTextSchema = z.string().trim().max(CHAT_MESSAGE_MAX_LENGTH);
const SeqSchema = z.number().int().nonnegative();

// ---------------------------------------------------------------------------------------------------
// Mentions (composer-context design-server.md, «Ссылка упоминания», «Упоминание», «Пределы»)

/** At most this many mentions in one message. */
export const MENTIONS_MAX = 10;
/** A snapshot longer than this many characters is written as a conversation file (KD-1). */
export const MENTION_INLINE_MAX_CHARS = 8000;

/**
 * A mention's reference: the owner's conversation, a document of a conversation's runs (its number as a string and
 * the conversation it is written in) or the owner's tracker task.
 */
export const MentionRefSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('conversation'), id: IdSchema }),
  z.object({
    kind: z.literal('document'),
    id: z.string().min(1).max(20),
    threadId: IdSchema,
  }),
  z.object({ kind: z.literal('task'), id: IdSchema }),
]);
export type MentionRef = z.infer<typeof MentionRefSchema>;
export type MentionKind = MentionRef['kind'];

/**
 * The reference of a mention whose conversation, or whose document's conversation, is in a project closed to the reader:
 * nothing but its kind.
 */
const ClosedMentionRefSchema = z.object({
  kind: z.enum(['conversation', 'document']),
  id: z.null(),
});

/** A mention's reference as its reader sees it now. */
export const ShownMentionRefSchema = z.union([
  MentionRefSchema,
  ClosedMentionRefSchema,
]);
export type ShownMentionRef = z.infer<typeof ShownMentionRefSchema>;

/** The root conversation the mention leads to; `null` — a tracker task, or a closed mention that names none. */
export function mentionedRootOf(ref: ShownMentionRef): string | null {
  if (ref.id === null || ref.kind === 'task') return null;
  return ref.kind === 'document' ? ref.threadId : ref.id;
}

/** Whether two references name the same thing. */
export function sameMentionRef(a: MentionRef, b: MentionRef): boolean {
  return (
    a.kind === b.kind &&
    a.id === b.id &&
    (a.kind !== 'document' ||
      b.kind !== 'document' ||
      a.threadId === b.threadId)
  );
}

/** The references in their order, each once. */
export function distinctMentionRefs<Ref extends MentionRef>(
  refs: readonly Ref[],
): Ref[] {
  return refs.filter(
    (ref, index) =>
      refs.findIndex((other) => sameMentionRef(other, ref)) === index,
  );
}

/** The reference of a mention, without its snapshot. */
export function mentionRefOf(mention: Mention): ShownMentionRef {
  if (mention.id === null) return { kind: mention.kind, id: null };
  return mention.kind === 'document'
    ? { kind: mention.kind, id: mention.id, threadId: mention.threadId }
    : { kind: mention.kind, id: mention.id };
}

/** The mentions of a request: at most `MENTIONS_MAX`, the same reference merged into one. */
const MentionRefsSchema = z
  .array(MentionRefSchema)
  .max(MENTIONS_MAX)
  .transform(distinctMentionRefs);

/**
 * A mention as a message carries it: the reference and its snapshot at the time of sending. `title` — `null` when
 * the mentioned was unavailable and has no snapshot; `text` — the snapshot in the entry, `null` when it is a file or
 * there is none; `fileId` — the conversation file holding the snapshot, also in the message's `files`. A closed one
 * (`id` — `null`) has none of them.
 */
const MentionSnapshotShape = {
  title: z.string().nullable(),
  text: z.string().nullable(),
  fileId: IdSchema.nullable(),
};
export const MentionSchema = z.union([
  z.discriminatedUnion('kind', [
    MentionRefSchema.options[0].extend(MentionSnapshotShape),
    MentionRefSchema.options[1].extend(MentionSnapshotShape),
    MentionRefSchema.options[2].extend(MentionSnapshotShape),
  ]),
  ClosedMentionRefSchema.extend({
    title: z.null(),
    text: z.null(),
    fileId: z.null(),
  }),
]);
export type Mention = z.infer<typeof MentionSchema>;

/** At most this many options in each group of GET /api/mentions (UXRD MN-01). */
export const MENTION_OPTIONS_MAX = 5;

/**
 * Query of GET /api/mentions: `q` — a fragment of the title, case aside; without it (or blank) the last changed.
 * `threadId` — the current conversation, never among the options.
 */
export const MentionOptionsQuerySchema = z.object({
  q: z.string().trim().max(200).optional(),
  threadId: IdSchema.optional(),
});
export type MentionOptionsQuery = z.infer<typeof MentionOptionsQuerySchema>;

/**
 * Response of GET /api/mentions (design-server.md, «Вариант упоминания»): the user's own live conversations,
 * documents of their trees and tasks of any status, each group recently changed first. A `null` title — not
 * titled yet.
 */
export const MentionOptionsResponseSchema = z.object({
  conversations: z
    .array(
      z.object({
        id: IdSchema,
        title: z.string().min(1).nullable(),
        updatedAt: z.iso.datetime(),
      }),
    )
    .max(MENTION_OPTIONS_MAX),
  documents: z
    .array(
      z.object({
        id: MentionRefSchema.options[1].shape.id,
        threadId: IdSchema,
        title: z.string(),
        threadTitle: z.string().min(1).nullable(),
        updatedAt: z.iso.datetime(),
      }),
    )
    .max(MENTION_OPTIONS_MAX),
  tasks: z
    .array(
      z.object({
        id: IdSchema,
        title: z.string(),
        status: TrackerTaskStatusSchema,
        updatedAt: z.iso.datetime(),
      }),
    )
    .max(MENTION_OPTIONS_MAX),
});
export type MentionOptionsResponse = z.infer<
  typeof MentionOptionsResponseSchema
>;

// ---------------------------------------------------------------------------------------------------
// What the user chose in the composer

/** The test-run trainer: the chat starts it as its sub-agent to create and test a new agent with the user. */
const TrainerToolSchema = z.object({ kind: z.literal('trainer') });

/** Plan mode: the agent only reads until the user approves its steps (turn-context KD-4). */
const PlanToolSchema = z.object({ kind: z.literal('plan') });

/**
 * One choice of the composer as a request names it: a library agent (`agent` and `deep_agent` records), a skill,
 * plan mode or the trainer. `id` is not checked as a UUID here: the service answers any id it cannot use with the same 404 as an
 * invisible record.
 */
const ToolChoiceSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('agent'), id: z.string().min(1) }),
  z.object({ kind: z.literal('skill'), id: z.string().min(1) }),
  PlanToolSchema,
  TrainerToolSchema,
]);
export type ToolChoice = z.infer<typeof ToolChoiceSchema>;

/** The `tools` of a request: each record once, plan mode and the trainer at most once each. */
const ToolChoicesSchema = z
  .array(ToolChoiceSchema)
  .refine(
    (tools) =>
      new Set(tools.map((tool) => ('id' in tool ? tool.id : tool.kind)))
        .size === tools.length,
    { message: 'A tool is chosen at most once' },
  );

/** One choice as a message keeps it: the chip of a chosen record, plan mode or the trainer. */
export const MessageToolSchema = z.discriminatedUnion('kind', [
  ChipRecordSchema,
  PlanToolSchema,
  TrainerToolSchema,
]);
export type MessageTool = z.infer<typeof MessageToolSchema>;

/** The records among a message's tools, in the order they were chosen. */
export function chosenRecords(tools: readonly MessageTool[]): ChipRecord[] {
  return tools.filter((tool) => 'id' in tool);
}

/** The message is sent in plan mode. */
export function inPlanMode(tools: readonly MessageTool[]): boolean {
  return tools.some((tool) => tool.kind === 'plan');
}

/** The message asks for the test-run trainer. */
export function choosesTrainer(
  tools: readonly (MessageTool | ToolChoice)[],
): boolean {
  return tools.some((tool) => tool.kind === 'trainer');
}

/** A message's tool as a request names it. */
export function toToolChoice(tool: MessageTool): ToolChoice {
  if (!('id' in tool)) return tool;
  return { kind: tool.kind === 'skill' ? 'skill' : 'agent', id: tool.id };
}

// ---------------------------------------------------------------------------------------------------
// Requests

/** A message's text may be empty only with files (conversation-files DC-3). */
const hasTextOrFiles = (body: {
  text: string;
  files?: readonly string[] | undefined;
}): boolean => body.text !== '' || (body.files?.length ?? 0) > 0;
const NEEDS_TEXT_OR_FILES = {
  message: 'A message needs text or files',
  path: ['text'],
};

/**
 * The fields of every send. `sendKey` is the send's key (runtime-fixes design-send.md, KD-5): one key is one send of
 * the user, a repeat of it creates nothing. `files` — the sender's uploaded files in the order of their tiles
 * (conversation-files KD-1); `text` may be empty only with files (DC-3).
 */
const sendFields = {
  text: MessageTextSchema,
  sendKey: z.uuid(),
  files: z.array(z.uuid()).optional(),
  /** What answers from the next turn on; only for a conversation with a CLI. */
  cli: CliChoiceSchema.optional(),
};

/** Body of POST /agents/:agentId/messages; `files` and `cli` — only for an agent of a CLI. */
export const SendMessageRequestSchema = z
  .object(sendFields)
  .refine(hasTextOrFiles, NEEDS_TEXT_OR_FILES);
export type SendMessageRequest = z.infer<typeof SendMessageRequestSchema>;

/**
 * Body of POST /threads/:threadId/messages: a send with the conversation's model and reasoning level (turn-context
 * KD-2). Taken only by the first message: without `model` the start chooses the model as before, `reasoning` is
 * `off` by default and needs `model`. A running conversation refuses both (400 VALIDATION_FAILED): its choice is
 * saved by PUT /threads/:threadId/model.
 */
const ThreadMessageBodySchema = z.object({
  ...sendFields,
  /** The record of the CLI's agent the first message starts the conversation with. */
  agentId: IdSchema.optional(),
  model: ModelChoiceSchema.shape.model.optional(),
  reasoning: ModelChoiceSchema.shape.reasoning.optional(),
  /** What the user chose in the composer; absent or empty — nothing. */
  tools: ToolChoicesSchema.optional(),
  /** The message's mentions (composer-context KD-1): references, snapshotted by the send. */
  mentions: MentionRefsSchema.optional(),
  /** What the user had open when he sent it; absent — the conversation alone. */
  screen: ScreenSchema.optional(),
  /** The project the first message starts the conversation in; a conversation never changes its project. */
  projectId: z.uuid().optional(),
});

export const SendThreadMessageRequestSchema = ThreadMessageBodySchema.refine(
  (body) => body.reasoning === undefined || body.model !== undefined,
  { message: 'reasoning needs model', path: ['reasoning'] },
).refine(hasTextOrFiles, NEEDS_TEXT_OR_FILES);
export type SendThreadMessageRequest = z.infer<
  typeof SendThreadMessageRequestSchema
>;

/**
 * Body of POST /threads/:threadId/delayed (composer-context Contract Definitions): the message as a send composes it
 * and `sendAt` — its term, ISO 8601 with an offset.
 */
export const DelayMessageRequestSchema = ThreadMessageBodySchema.pick({
  text: true,
  files: true,
  tools: true,
  mentions: true,
  screen: true,
})
  .extend({ sendAt: z.iso.datetime({ offset: true }) })
  .refine(hasTextOrFiles, NEEDS_TEXT_OR_FILES);
export type DelayMessageRequest = z.infer<typeof DelayMessageRequestSchema>;

/**
 * A delayed message as the user composed it, the `message` of its row: the text, the files' summaries, the
 * tools and the mentions' references — no snapshots, the send at its term takes them (AC-03.4).
 */
export const DelayedMessageContentSchema = z.object({
  text: MessageTextSchema,
  files: z.array(FileSummarySchema),
  tools: z.array(MessageToolSchema),
  mentions: z.array(MentionRefSchema),
  /** What the user had open when he delayed it; `null` — the conversation alone. */
  screen: ScreenSchema.nullable(),
});
export type DelayedMessageContent = z.infer<typeof DelayedMessageContentSchema>;

/**
 * A delayed message of a conversation (composer-context «Отложенное сообщение»): `sendAt` — its term in UTC;
 * `refusal` — `null` while it waits, otherwise why its send was refused.
 */
export const DelayedMessageSchema = DelayedMessageContentSchema.extend({
  id: IdSchema,
  mentions: z.array(ShownMentionRefSchema),
  sendAt: z.iso.datetime(),
  createdAt: z.iso.datetime(),
  refusal: SendRefusalSchema.nullable(),
});
export type DelayedMessage = z.infer<typeof DelayedMessageSchema>;

/**
 * Response of POST /threads/:threadId/delayed/:delayedId/send: `null` — the message was accepted and its row is gone;
 * a reason — refused, and the row keeps it.
 */
export const SendDelayedResponseSchema = z.object({
  refusal: SendRefusalSchema.nullable(),
});
export type SendDelayedResponse = z.infer<typeof SendDelayedResponseSchema>;

/**
 * Body of POST /threads/:threadId/fork (improvements design-server.md, KD-6), optional: at most one of `throughSeq` —
 * the message the fork inherits the history through — and `edit` — the user's message `seq` replaced by `text`
 * (with its `tools`, as a send). Neither forks the whole conversation. The edit carries no files: the fork takes the
 * edited message's, and its `text` may be empty only when that message has files (conversation-files KD-2), which
 * the server checks.
 */
export const ForkRequestSchema = z
  .object({
    throughSeq: z.number().int().min(1).optional(),
    edit: z
      .object({
        text: MessageTextSchema,
        seq: z.number().int().min(1),
        tools: ToolChoicesSchema.optional(),
        /** The mentions of the edited text (composer-context DC-4); without them the edit carries none. */
        mentions: MentionRefsSchema.optional(),
        /** What the user had open when he sent the edit; absent — the conversation alone. */
        screen: ScreenSchema.optional(),
      })
      .optional(),
  })
  .refine((body) => body.throughSeq === undefined || body.edit === undefined, {
    message: 'At most one of throughSeq and edit',
  })
  .default({});
export type ForkRequest = z.infer<typeof ForkRequestSchema>;

/**
 * Query of the history routes (live-feed KD-5): `beforeSeq` — the window before that entry, `afterSeq` — the entries
 * after it; neither — the last window. At most one of them. The `inherited` route reads from the start without one.
 */
export const HistoryQuerySchema = z
  .object({
    beforeSeq: z.coerce.number().int().nonnegative().optional(),
    afterSeq: z.coerce.number().int().nonnegative().optional(),
  })
  .refine(
    (query) => query.beforeSeq === undefined || query.afterSeq === undefined,
    { message: 'At most one of beforeSeq and afterSeq' },
  );
export type HistoryQuery = z.infer<typeof HistoryQuerySchema>;

/**
 * Body of POST /decisions/:decisionId: `args` are the tool's full arguments when edited. `allowInConversation`
 * («allow in this conversation») also allows the card's MCP pair to the conversation; only with `approve: true`.
 * `answers` — the user's answers to an `agents.question` card, by the id of a step or a field; without them nothing
 * is answered (chat-forms KD-2). `token` — the user's own token on an `agents.connect` card of a `token`
 * server (personal-token KD-3): it goes to his account, never into the card's resolution. `comment` — what the user
 * says with a refusal; the agent reads it. `forSession` («allow until the reply ends») — only with `approve: true` on
 * an `agents.cli_permission` card whose program offers it.
 */
export const DecisionRequestSchema = z
  .object({
    approve: z.boolean(),
    args: z.record(z.string(), z.unknown()).optional(),
    allowInConversation: z.literal(true).optional(),
    answers: FormAnswersSchema.optional(),
    token: McpTokenSchema.optional(),
    comment: ChatTextSchema.optional(),
    forSession: z.literal(true).optional(),
  })
  .refine((body) => body.approve || body.allowInConversation === undefined, {
    message: 'allowInConversation needs approve: true',
    path: ['allowInConversation'],
  })
  .refine((body) => !body.approve || body.comment === undefined, {
    message: 'comment needs approve: false',
    path: ['comment'],
  })
  .refine((body) => body.approve || body.forSession === undefined, {
    message: 'forSession needs approve: true',
    path: ['forSession'],
  });
export type DecisionRequest = z.infer<typeof DecisionRequestSchema>;

/** Query of GET /events: `thread:<threadId>` or `agent:<agentId>`; an unknown value is not an error. */
export const EventsQuerySchema = z.object({
  watch: z.string().max(512).optional(),
});
export type EventsQuery = z.infer<typeof EventsQuerySchema>;

// ---------------------------------------------------------------------------------------------------
// Command responses

/** 202 of a sent message; null for the first message of a conversation, which becomes the task. */
export const SendMessageResponseSchema = z.object({
  messageId: z.string().min(1).nullable(),
});
export type SendMessageResponse = z.infer<typeof SendMessageResponseSchema>;

/** 200 of POST /threads/:threadId/interrupt and POST /agents/:agentId/interrupt; the request has no body. */
export const InterruptResponseSchema = z.object({
  outcome: z.enum(['interrupted', 'not_active']),
});
export type InterruptResponse = z.infer<typeof InterruptResponseSchema>;

/** 200 of POST /agents/:agentId/stop: the ids of the stopped agents. */
export const StopResponseSchema = z.object({
  stopped: z.array(z.string().min(1)),
});
export type StopResponse = z.infer<typeof StopResponseSchema>;

/** 201 of POST /agents/:agentId/restart: the new agent. */
export const RestartResponseSchema = z.object({ agentId: z.string().min(1) });
export type RestartResponse = z.infer<typeof RestartResponseSchema>;

/** 200 of POST /decisions/:decisionId. */
export const DecisionResponseSchema = z.object({
  outcome: z.enum(['resolved', 'already_resolved']),
});
export type DecisionResponse = z.infer<typeof DecisionResponseSchema>;

/**
 * 400 VALIDATION_FAILED of POST /decisions/:decisionId whose answers fail the check of the card's form
 * (chat-forms KD-2): the violations by the id of a step or a field; the card stays open.
 */
export const AnswersInvalidErrorSchema = ApiErrorSchema.extend({
  errorCode: z.literal('VALIDATION_FAILED'),
  reason: z.literal('answers_invalid'),
  violations: z.array(FormViolationSchema).min(1),
});
export type AnswersInvalidError = z.infer<typeof AnswersInvalidErrorSchema>;

/** GET /spend: the current UTC month and the owner's cost in it. */
export const SpendResponseSchema = z.object({
  month: z.string().regex(/^\d{4}-\d{2}$/),
  costUsd: z.number().nonnegative(),
});
export type SpendResponse = z.infer<typeof SpendResponseSchema>;

/** GET /agents/awaiting: open decision requests in all the owner's conversations. */
export const AwaitingCountSchema = z.object({
  count: z.number().int().nonnegative(),
});
export type AwaitingCount = z.infer<typeof AwaitingCountSchema>;

// ---------------------------------------------------------------------------------------------------
// Agents

/**
 * The record a run started from, as it was at the start (design-runtime.md):
 * `author` is `null` for a system record, `subagent` is the subagent's name for a run of a subagent.
 * The record's live state the web reads from GET /api/library by `recordId`.
 */
export const RunOriginSchema = z.object({
  recordId: IdSchema,
  kind: StartableKindSchema,
  version: VersionSchema,
  name: z.string().min(1),
  author: z.object({ id: IdSchema, name: z.string() }).nullable(),
  builtinKey: z.string().min(1).nullable(),
  subagent: z.string().min(1).nullable(),
});
export type RunOrigin = z.infer<typeof RunOriginSchema>;

/**
 * Why a queued agent does not start yet (turn-context KD-7): `agent_limit` — its owner already runs as many agents
 * as `running_agents_settings.perUser` allows. Derived when read, never stored.
 */
export const AgentWaitReasonSchema = z.enum(['agent_limit']);
export type AgentWaitReason = z.infer<typeof AgentWaitReasonSchema>;

/**
 * An agent (design-agents.md, AgentView) as the API returns it. `name` is the run's name from its
 * snapshot; `origin` is `null` for a conversation's root; `firstRun` — the owner had no earlier
 * session with this record.
 */
export const AgentViewSchema = z.object({
  agentId: z.string().min(1),
  parentId: z.string().min(1).nullable(),
  rootId: z.string().min(1),
  depth: z.number().int().nonnegative(),
  name: z.string().min(1),
  origin: RunOriginSchema.nullable(),
  firstRun: z.boolean(),
  description: z.string(),
  model: z.string().min(1),
  status: AgentStatusSchema,
  failureReason: z.string().nullable(),
  /** `agent_limit` while the agent is queued and its owner's running agents fill the limit; else `null`. */
  waitReason: AgentWaitReasonSchema.nullable(),
  forkedFrom: z
    .object({ agentId: z.string().min(1), throughSeq: SeqSchema })
    .nullable(),
  createdAt: z.iso.datetime(),
  finishedAt: z.iso.datetime().nullable(),
});
export type AgentView = z.infer<typeof AgentViewSchema>;

/** An agent with its subtree. */
export type AgentNode = AgentView & { readonly children: AgentNode[] };
export const AgentNodeSchema: z.ZodType<AgentNode> = AgentViewSchema.extend({
  get children() {
    return z.array(AgentNodeSchema);
  },
});

// ---------------------------------------------------------------------------------------------------
// History

/** How a child agent ended, as its parent learns it. */
const ChildEndSchema = AgentStatusSchema.extract([
  'completed',
  'failed',
  'stopped',
]);

function entry<K extends string, C extends z.ZodType>(kind: K, content: C) {
  return z.object({
    seq: SeqSchema,
    kind: z.literal(kind),
    createdAt: z.iso.datetime(),
    content,
  });
}

/**
 * The plugin and the title of the action a call names, written into the call when it is opened: the call reads the same
 * after the plugin is gone.
 */
export const CalledActionSchema = z.object({
  plugin: z.object({ key: z.string().min(1), name: z.string().min(1) }),
  title: z.string().min(1),
  /** What the call is about, for its row: a file, a command. */
  subject: z.string().min(1).optional(),
});
export type CalledAction = z.infer<typeof CalledActionSchema>;

/**
 * How a tool call reads for the user: the tool's human title and the labels of its arguments by
 * key, a nested argument by its dotted path without list indexes (`message.to`). Absent when the tool, or an argument, has no
 * title: the technical name and the key are shown. `action` — on a call of a plugin's action only.
 */
const ToolDisplayShape = {
  toolTitle: z.string().min(1).optional(),
  argLabels: z.record(z.string(), z.string()).optional(),
  action: CalledActionSchema.optional(),
};

/** The public progress of a procedure, derived from its version and committed calls. */
const ProcedureOperationViewSchema = z
  .object({
    id: z.string().min(1),
    kind: z.enum(['script', 'task']),
    title: z.string().min(1),
  })
  .and(
    z.discriminatedUnion('status', [
      z.object({ status: z.enum(['pending', 'not_run']) }),
      z.object({
        status: z.enum(['running', 'completed']),
        callId: z.string().min(1),
        childTaskId: z.string().min(1).optional(),
      }),
      z.object({
        status: z.enum(['failed', 'stopped']),
        callId: z.string().min(1),
        childTaskId: z.string().min(1).optional(),
        reason: z.string().min(1),
      }),
    ]),
  );

export const ProcedureCallViewSchema = z
  .object({
    name: z.string().min(1),
    description: z.string().min(1),
    operations: z.array(ProcedureOperationViewSchema),
  })
  .and(
    z.discriminatedUnion('status', [
      z.object({ status: z.enum(['pending', 'running', 'completed']) }),
      z.object({
        status: z.enum(['incomplete', 'stopped']),
        reason: z.string().min(1),
      }),
    ]),
  );
export type ProcedureCallView = z.infer<typeof ProcedureCallViewSchema>;

/** A tool call of a model answer or of an `action_call`; an open call carries its state. */
export const AnswerToolCallSchema = z.object({
  callId: z.string().min(1),
  tool: z.string().min(1),
  server: z.string().nullable(),
  args: z.unknown(),
  state: ToolCallStateSchema,
  procedure: ProcedureCallViewSchema.optional(),
  /**
   * The agents a `start_agent`, `start_deep_agent`, `start_trainer` or `task` call launched, in launch order (a
   * list delegation: item order); each is an `agentId` of the history's `agents` tree. Absent when the call
   * launched nothing.
   */
  agentIds: z.array(z.string().min(1)).min(1).optional(),
  ...ToolDisplayShape,
  /** The code of a saved script, on a call of that script. */
  scriptCode: z.string().optional(),
});
export type AnswerToolCall = z.infer<typeof AnswerToolCallSchema>;

/**
 * The mark of a message a schedule sent (schedules KD-5): the schedule, its name at the time of sending and
 * whether the run was manual. The model never sees it.
 */
export const ScheduleMarkSchema = z.object({
  scheduleId: z.string().min(1),
  name: z.string(),
  manual: z.boolean(),
});
export type ScheduleMark = z.infer<typeof ScheduleMarkSchema>;

/** What happened in a conversation the assistant follows, as the assistant learns it. */
export const ConversationNewsSchema = z.object({
  conversationId: IdSchema,
  title: z.string().nullable(),
  event: z.enum(['finished', 'failed', 'needs_decision']),
});
export type ConversationNews = z.infer<typeof ConversationNewsSchema>;

/**
 * A source of a tool call (chat-elements KD-1): a link of the MCP server's answer with its number in the agent's turn,
 * its title — the link's title, else its name — and its address, both masked and kept as text.
 */
export const ToolSourceSchema = z.object({
  number: z.number().int().positive(),
  title: z.string(),
  url: z.string(),
});
export type ToolSource = z.infer<typeof ToolSourceSchema>;

/** The end of a tool call: its outcome and what it returned. */
export const ToolResultEntrySchema = entry(
  'tool_result',
  z.object({
    callId: z.string(),
    tool: z.string(),
    server: z.string().nullable(),
    args: z.unknown(),
    outcome: ToolOutcomeSchema,
    refusalReason: ToolRefusalReasonSchema.nullable(),
    /** What the refusal's text names; `null` when it names nothing. */
    refusalDetail: RefusalDetailSchema.nullable(),
    text: z.string().nullable(),
    /** Script output of a `run_code` call: `null` when the run failed, absent for other tools. */
    output: z.string().nullable().optional(),
    /**
     * Why a started code run, a program on the user's computer or a background command of a CLI was cut off:
     * `timed_out` stands with `tool_error`, the others with `interrupted`; absent for every other call.
     */
    interruption: ToolInterruptionSchema.optional(),
    /** `text` of a CLI's call holds only the last part of the output; absent for every other call. */
    cut: z.literal(true).optional(),
    /** The code a CLI's command ended with; absent when it named none and for every other call. */
    exitCode: z.number().int().optional(),
    /** A `try_script` call: the tools whose calls were recorded and not sent, in call order; absent for other tools. */
    recorded: z.array(z.string()).optional(),
    startedAt: z.iso.datetime().nullable(),
    finishedAt: z.iso.datetime().nullable(),
    /** The file a `save_file` call saved; `null` for every other call. */
    file: FileSummarySchema.nullable(),
    /** The `ui://` widget the listing of the called MCP tool named; absent for every other call. */
    resourceUri: z.string().optional(),
    /** The app a successful `create_app` or `edit_app` call saved; absent for every other call. */
    app: AppRefSchema.optional(),
    /** The call's sources by ascending number; empty without any. */
    sources: z.array(ToolSourceSchema),
  }),
);
export type ToolResultEntry = z.infer<typeof ToolResultEntrySchema>;

/**
 * One entry of an agent's history (design-agents.md, HistoryEntry) as the agents' `history` returns it:
 * a `model_answer` carries its tool calls. A `task` carries `tools` only at a conversation's root: its
 * first message becomes the root's task. `schedule` marks a message a schedule sent; `null` for one typed
 * by hand. `sentAt` — when the user sent a `task` or a `user_message`, ISO 8601 in UTC; `null` on a subagent's
 * `task` (turn-context KD-1). `tools` — what the user chose for the message, empty without any. `files` — the
 * message's attachments, empty without any (conversation-files KD-2). `mentions` — its mentions with their snapshots,
 * empty without any (composer-context KD-1).
 */
export const HistoryEntrySchema = z.discriminatedUnion('kind', [
  entry(
    'task',
    z.object({
      text: z.string(),
      tools: z.array(MessageToolSchema),
      schedule: ScheduleMarkSchema.nullable(),
      /** The user's words, passed on by their personal assistant; absent on every other message. */
      fromAssistant: z.literal(true).optional(),
      sentAt: z.iso.datetime().nullable(),
      files: z.array(FileSummarySchema),
      mentions: z.array(MentionSchema),
    }),
  ),
  entry(
    'user_message',
    z.object({
      text: z.string(),
      tools: z.array(MessageToolSchema),
      schedule: ScheduleMarkSchema.nullable(),
      /** The user's words, passed on by their personal assistant; absent on every other message. */
      fromAssistant: z.literal(true).optional(),
      sentAt: z.iso.datetime().nullable(),
      files: z.array(FileSummarySchema),
      mentions: z.array(MentionSchema),
    }),
  ),
  entry('agent_message', z.object({ text: z.string(), agentId: z.string() })),
  entry(
    'child_report',
    z.object({
      agentId: z.string(),
      description: z.string(),
      status: ChildEndSchema,
      reason: z.string().nullable(),
      text: z.string().nullable(),
      document: DocumentRefSchema.nullable(),
      toolCalls: z.number().int().nonnegative(),
      durationMs: z.number().int().nonnegative(),
    }),
  ),
  entry(
    'model_answer',
    z.object({
      /** The model call that wrote the answer: the id its streamed parts carried, so the feed matches its draft. */
      generationId: z.string().min(1),
      text: z.string(),
      toolCalls: z.array(AnswerToolCallSchema),
      /** The model's reasoning text before the answer; `null` when it did not reason or the text is empty (turn-context KD-3). */
      reasoning: z.string().nullable(),
      /** When the first chunk of the answer arrived, ISO 8601 in UTC; `null` when it was not recorded (chat-elements KD-4). */
      firstTokenAt: z.iso.datetime().nullable(),
      /** The `cli_agent` call whose sub-agent answered: the answer stands inside it and is not the conversation's. */
      parentCallId: z.string().min(1).optional(),
    }),
  ),
  entry('action_call', z.object({ call: AnswerToolCallSchema })),
  ToolResultEntrySchema,
  entry(
    'notice',
    z.object({
      text: z.string(),
      /** The final subagent whose completed report a deep agent's refused answer lacked (MC-15); absent for other notices. */
      missingReport: z.string().min(1).optional(),
      /**
       * The outcome of a training round (trainer-continue design-server.md, KD-7): its version's counts, or `null` when
       * the trainer found nothing to improve; absent for other notices.
       */
      trainingRound: TrainingRoundSchema.nullable().optional(),
      /** The chat goes on from the cut-off answer right before this notice; absent for other notices. */
      goesOn: z.literal(true).optional(),
      /** What a conversation the assistant follows told it; absent for other notices. */
      news: ConversationNewsSchema.optional(),
    }),
  ),
  entry(
    'event',
    z.object({
      event: HistoryEventSchema,
      /** The failure's reason, or a `CliInterruption` of `interrupted`. */
      reason: z.string().nullable(),
      /** Only on the `failed` of a CLI's turn. */
      ...CliFailureDetailShape,
      /** The model of the failed call on `failed`; `null` on a runtime failure and every other event (turn-context KD-8). */
      model: z.string().nullable(),
      /** `true` on the `compaction_failed` of a manual compaction; absent on every other event (context-compaction KD-9). */
      manual: z.literal(true).optional(),
    }),
  ),
  entry(
    'compaction',
    z.object({
      summary: z.string(),
      /** The last entry the summary covers; the entries after it up to the compaction are the tail. */
      throughSeq: SeqSchema,
      /** The preview length of the tail's tool results, or `null` when the tail is shown verbatim (context-compaction KD-5). */
      tailPreviewChars: z.number().int().min(1).nullable(),
    }),
  ),
]);
export type HistoryEntry = z.infer<typeof HistoryEntrySchema>;

/**
 * The fields `endsTurn` reads: the storage form of `agents` and the screen form `HistoryEntry` both pass without
 * mapping (chat-elements, «Правило конца хода `endsTurn`»). A platform message is not among them: it is in no feed
 * and ends no turn.
 */
export type TurnEndInput =
  | {
      readonly kind: 'model_answer';
      readonly content: {
        readonly toolCalls: readonly unknown[];
        readonly parentCallId?: string;
      };
    }
  | {
      readonly kind: 'event';
      readonly content: { readonly event: HistoryEvent };
    }
  | {
      readonly kind: Exclude<
        HistoryEntryKind,
        'model_answer' | 'event' | 'platform_message'
      >;
    };

/** The events that end a turn: an interrupt, a stop and a failure write no answer of their own. */
const TURN_END_EVENTS: readonly HistoryEvent[] = [
  'interrupted',
  'stopped',
  'failed',
];

/**
 * The entry ends an agent's turn (chat-elements KD-2): an answer without tool calls, unless a CLI's sub-agent gave it, or
 * an `interrupted`, `stopped` or `failed` event. A turn is the entries after the last entry this holds for; the tools step and the feed both split
 * history by it.
 */
export function endsTurn(entry: TurnEndInput): boolean {
  if (entry.kind === 'model_answer')
    return (
      entry.content.toolCalls.length === 0 &&
      entry.content.parentCallId === undefined
    );
  if (entry.kind === 'event')
    return TURN_END_EVENTS.includes(entry.content.event);
  return false;
}

/** A message not yet delivered to the agent, in queue order; the user's carries its files (conversation-files DC-5). */
export const PendingMessageSchema = z.discriminatedUnion('source', [
  z.object({
    messageId: z.string().min(1),
    source: z.literal('user'),
    text: z.string(),
    /** The user's words, passed on by their personal assistant; absent on every other message. */
    fromAssistant: z.literal(true).optional(),
    files: z.array(FileSummarySchema),
    mentions: z.array(MentionSchema),
    createdAt: z.iso.datetime(),
  }),
  z.object({
    messageId: z.string().min(1),
    source: z.literal('parent'),
    text: z.string(),
    createdAt: z.iso.datetime(),
  }),
  z.object({
    messageId: z.string().min(1),
    source: z.literal('report'),
    agentDescription: z.string(),
    status: ChildEndSchema,
    createdAt: z.iso.datetime(),
  }),
]);
export type PendingMessage = z.infer<typeof PendingMessageSchema>;

// ---------------------------------------------------------------------------------------------------
// Decisions

export const ConfirmationKindSchema = z.enum([
  AGENTS_TOOL_CONFIRMATION,
  AGENTS_BRIEF_CONFIRMATION,
  LIBRARY_RECORD_CONFIRMATION,
  AGENTS_QUESTION_CONFIRMATION,
  AGENTS_ELICITATION_CONFIRMATION,
  IDENTITY_INSTRUCTIONS_CONFIRMATION,
  AGENTS_ACTION_PLAN_CONFIRMATION,
  AGENTS_CONNECT_CONFIRMATION,
  TRAINER_PLAN_CONFIRMATION,
  TRAINER_OFFER_CONFIRMATION,
  AGENTS_CLI_PERMISSION_CONFIRMATION,
  AGENTS_CLI_PLAN_CONFIRMATION,
]);
export type ConfirmationKind = z.infer<typeof ConfirmationKindSchema>;

/** What a record tool's card does to the record. */
export const LibraryRecordActionSchema = z.enum(['create', 'edit', 'delete']);
export type LibraryRecordAction = z.infer<typeof LibraryRecordActionSchema>;

/** The card of one record kind: `next` and `previous` hold the content of that kind. */
function libraryRecordCardOf<K extends string, C extends z.ZodType>(
  kind: K,
  content: C,
) {
  const text = { name: z.string(), description: z.string(), content };
  return z.object({
    action: LibraryRecordActionSchema,
    /** The record; on `create` the id `review` chose for it. */
    recordId: IdSchema,
    kind: z.literal(kind),
    /** A system record: a create with `system: true`, or an edit or a delete of a record without an owner. */
    system: z.boolean(),
    /** The record after the change; `null` on `delete`. */
    next: z.object(text).nullable(),
    /** The saved record and the version the user saw; `null` on `create`. */
    previous: z.object({ ...text, version: VersionSchema }).nullable(),
  });
}

/** Content of a `library.record` card (deep-agents design-agent-types.md, KD-3). */
export const LibraryRecordCardSchema = z.discriminatedUnion('kind', [
  libraryRecordCardOf(RecordKindSchema.enum.agent, AgentContentSchema),
  libraryRecordCardOf(RecordKindSchema.enum.deep_agent, DeepAgentContentSchema),
]);
export type LibraryRecordCard = z.infer<typeof LibraryRecordCardSchema>;

/**
 * Status of a confirmation: `open` while its question waits, `resolved` once answered, `cancelled`
 * once a stop ended it.
 */
export const ConfirmationStatusSchema = z.enum([
  'open',
  'resolved',
  'cancelled',
]);
export type ConfirmationStatus = z.infer<typeof ConfirmationStatusSchema>;

/** The fields of a decision request every kind has. */
const ConfirmationShape = {
  decisionId: z.string().min(1),
  agentId: z.string().min(1),
  /** The tool call that asked: an `ask_user` row finds its decision by it (chat-forms, «Операции»). */
  callId: z.string().min(1),
  /** The card is answered on another computer of the user, not by the client that reads it; absent otherwise. */
  otherDesktop: z.literal(true).optional(),
  /** The agent's description. */
  description: z.string(),
  /** The record the asking agent started from; `null` for a conversation's root. */
  origin: RunOriginSchema.nullable(),
  tool: z.string().min(1),
  server: z.string().nullable(),
  /** The arguments the model requested. */
  args: z.unknown(),
  /** The card content: the tool's confirmation content (for a brief: the deep agent and its three fields). */
  content: z.unknown(),
  status: ConfirmationStatusSchema,
  /**
   * Set when `resolved`: the decision and the arguments the call ran with; `allowInConversation` only when the
   * answer was «allow in this conversation»; `answers` only on an answered `agents.question` card, absent on a
   * skipped one, and on an accepted `agents.elicitation` card; `comment` only on a refusal the user gave one with;
   * `forSession` only when the answer was «allow until the reply ends».
   */
  resolution: z
    .object({
      approve: z.boolean(),
      args: z.unknown(),
      allowInConversation: z.literal(true).optional(),
      answers: FormAnswersSchema.optional(),
      comment: z.string().optional(),
      forSession: z.literal(true).optional(),
    })
    .nullable(),
  createdAt: z.iso.datetime(),
  resolvedAt: z.iso.datetime().nullable(),
  ...ToolDisplayShape,
};

/**
 * A decision request in any status, by kind: an `agents.question` card holds its form; an `agents.elicitation`
 * card holds the form of the server's request, the server's name, its address from the registry and its message
 * whole (chat-forms KD-4); a card of a CLI holds what the CLI asks.
 */
export const ConfirmationSchema = z.discriminatedUnion('kind', [
  z.object({
    ...ConfirmationShape,
    kind: ConfirmationKindSchema.exclude([
      AGENTS_QUESTION_CONFIRMATION,
      AGENTS_ELICITATION_CONFIRMATION,
      AGENTS_CLI_PERMISSION_CONFIRMATION,
      AGENTS_CLI_PLAN_CONFIRMATION,
    ]),
  }),
  z.object({
    ...ConfirmationShape,
    kind: z.literal(AGENTS_QUESTION_CONFIRMATION),
    content: FormSchema,
  }),
  z.object({
    ...ConfirmationShape,
    kind: z.literal(AGENTS_ELICITATION_CONFIRMATION),
    content: FormSchema,
    server: z.string(),
    serverUrl: z.string(),
    serverMessage: z.string(),
  }),
  z.object({
    ...ConfirmationShape,
    kind: z.literal(AGENTS_CLI_PERMISSION_CONFIRMATION),
    content: CliPermissionSchema,
  }),
  z.object({
    ...ConfirmationShape,
    kind: z.literal(AGENTS_CLI_PLAN_CONFIRMATION),
    content: CliPlanSchema,
  }),
]);
export type Confirmation = z.infer<typeof ConfirmationSchema>;

// ---------------------------------------------------------------------------------------------------
// Views

/** The fields of a background script in both states. */
const BackgroundScriptShape = {
  /** The script's task: `POST /agents/:agentId/stop` takes it. */
  id: z.string().min(1),
  /** The call in the feed that started the script. */
  callId: z.string().min(1),
  /** The run's description, or the saved script's name. */
  title: z.string(),
  /** The saved script's name; `null` for a `run_code` call. */
  script: z.string().nullable(),
  startedAt: z.iso.datetime(),
};

/**
 * A code run that outlived its call: the call's result says it went to the background, and its real end is here,
 * with the fields of a call's result.
 */
export const BackgroundScriptSchema = z.discriminatedUnion('state', [
  z.object({ ...BackgroundScriptShape, state: z.literal('running') }),
  z.object({
    ...BackgroundScriptShape,
    state: z.literal('finished'),
    finishedAt: z.iso.datetime(),
    outcome: ToolOutcomeSchema,
    text: z.string().nullable(),
    /** What the script printed; `null` when the run failed. */
    output: z.string().nullable(),
    /** Why the script ended `interrupted`; absent for every other outcome. */
    interruption: RunInterruptionSchema.optional(),
  }),
]);
export type BackgroundScript = z.infer<typeof BackgroundScriptSchema>;

/** Chat status for the composer (design-chat.md, State Transitions). */
export const ChatStatusSchema = z.enum([
  'idle',
  'working',
  'awaiting_confirmation',
  'interrupted',
  'failed',
]);
export type ChatStatus = z.infer<typeof ChatStatusSchema>;

/** Next `afterSeq` to read from, or null when everything is read; `null` in a window read without `afterSeq`. */
const NextAfterSeqSchema = SeqSchema.nullable();
/** Shown entries exist before the first entry of the window (live-feed KD-5). */
const HasOlderSchema = z.boolean();

/** What the conversation last did to the record in focus (KD-6). */
export const RecordFocusActionSchema = z.enum([
  'read',
  'created',
  'changed',
  'deleted',
  'started',
]);
export type RecordFocusAction = z.infer<typeof RecordFocusActionSchema>;

/** The record in focus: the conversation's last successful record action. */
export const RecordFocusSchema = z.object({
  recordId: IdSchema,
  action: RecordFocusActionSchema,
  at: z.iso.datetime(),
});
export type RecordFocus = z.infer<typeof RecordFocusSchema>;

/**
 * The training an agent belongs to (self-learning design-training.md): the trained agent, the training — its
 * trainer's id — and whether this is the trainer itself rather than a replay below it. `null` outside a training, the
 * chat that started a test run included. In a test run
 * (`testRun`) `agentId` is `null` until the agent is created and after it is deleted.
 */
export const ConversationTrainingSchema = z
  .object({
    agentId: IdSchema.nullable(),
    trainingId: IdSchema,
    isRoot: z.boolean(),
    testRun: z.boolean(),
    /** The test run's summary in its trainer's history view (create-and-test design-trainer-dialog.md, KD-9); otherwise `null`. */
    run: TestRunSummarySchema.nullable(),
    /** Why the tree's trainer takes no message now (trainer-continue design-server.md, KD-1); `null` — it takes one. */
    closedReason: TrainerClosedReasonSchema.nullable(),
    /**
     * The name of the training's agent or of the agent the test run created, kept after its deletion; `null` in a test
     * run before its agent exists (trainer-continue design-server.md, «Вид беседы: изменённые поля»).
     */
    agentName: z.string().nullable(),
    /** The number of the training's latest round, from 1; `null` in a test run, whose rounds are `run.rounds`. */
    round: z.number().int().positive().nullable(),
  })
  .nullable();
export type ConversationTraining = z.infer<typeof ConversationTrainingSchema>;

/** GET /threads/:threadId/history. */
export const ConversationViewSchema = z.object({
  thread: ThreadSummarySchema,
  /** The project of the conversation; `null` — outside projects. */
  projectId: z.uuid().nullable(),
  chat: z.object({
    status: ChatStatusSchema,
    /** Set when `failed`. */
    failureReason: z.string().nullable(),
    /** The conversation's root: its id is the conversation's. */
    rootAgentId: z.string().min(1),
    /**
     * The model of the next turn: the saved choice, else the conversation's model (turn-context KD-2); the executor's
     * name in a conversation with a CLI.
     */
    model: z.string().min(1),
    /** The reasoning level of the next turn, read like `model`. */
    reasoning: ReasoningLevelSchema,
    /** The failed turn may be retried (`isRetryable`, turn-context KD-5). */
    retryable: z.boolean(),
    /** The «Compact context» command is offered (context-compaction KD-10). */
    compactable: z.boolean(),
    /** The root's `waitReason` (turn-context KD-7). */
    waitReason: AgentWaitReasonSchema.nullable(),
    /**
     * The input tokens of the root's last model call after its last compaction; `null` until a call follows the
     * conversation's start or its last compaction (chat-elements KD-5).
     */
    contextTokens: z.number().int().nonnegative().nullable(),
    /**
     * The compaction threshold in tokens for the model of the next turn, `model` (context-window FR-02); `null` in a
     * conversation with a CLI, which keeps its context itself.
     */
    compactionThreshold: z.number().int().positive().nullable(),
    /** `null` — a conversation with a model. */
    cli: CliViewSchema.nullable(),
    /** The cost in dollars of every model call of the tasks under this root; `0` before any (chat-elements KD-5). */
    costUsd: z.number().nonnegative(),
  }),
  entries: z.array(HistoryEntrySchema).max(HISTORY_PAGE_SIZE),
  nextAfterSeq: NextAfterSeqSchema,
  hasOlder: HasOlderSchema,
  pending: z.array(PendingMessageSchema),
  decisions: z.array(ConfirmationSchema),
  agents: z.array(AgentNodeSchema),
  /** The root's own background scripts, running and finished, by start time. */
  scripts: z.array(BackgroundScriptSchema),
  /** `null` while the chat has not touched a record. */
  focus: RecordFocusSchema.nullable(),
  training: ConversationTrainingSchema,
  /** The root's «seen through» mark at the moment of reading: the web puts the unread divider after it. */
  seenThroughSeq: SeqSchema,
  /** The tracker task the conversation is linked to, with its current title; `null` — none (task-tracker DC-7). */
  trackerTask: ConversationTrackerTaskSchema,
  /** The mention references of the window the user cannot open now (composer-context DC-5). */
  unavailableMentions: z.array(MentionRefSchema),
  /** The `seq` of the window's messages whose text is starred (composer-context KD-4). */
  starredSeqs: z.array(SeqSchema),
  /** The conversation's delayed messages by term, one term by creation (composer-context KD-6). */
  delayed: z.array(DelayedMessageSchema),
  /** The MCP tools allowed to the conversation, in the order they were allowed. */
  grantedTools: z.array(GrantedToolSchema),
});
export type ConversationView = z.infer<typeof ConversationViewSchema>;

/** GET /agents/:agentId/history. */
export const AgentPageViewSchema = z.object({
  agent: AgentViewSchema.extend({
    threadId: z.string().min(1),
    /** The parent agent's description; absent when the parent is the conversation's root. */
    parentDescription: z.string().optional(),
  }),
  entries: z.array(HistoryEntrySchema).max(HISTORY_PAGE_SIZE),
  nextAfterSeq: NextAfterSeqSchema,
  hasOlder: HasOlderSchema,
  pending: z.array(PendingMessageSchema),
  decisions: z.array(ConfirmationSchema),
  children: z.array(AgentNodeSchema),
  /** The agent's own background scripts, running and finished, by start time. */
  scripts: z.array(BackgroundScriptSchema),
  training: ConversationTrainingSchema,
  /** `null` — an agent on a model. */
  cli: CliViewSchema.nullable(),
  /** The messages the user's stop took out of the queue of a CLI's agent; empty for an agent on a model. */
  delayed: z.array(DelayedMessageSchema),
});
export type AgentPageView = z.infer<typeof AgentPageViewSchema>;

/** GET /agents/:agentId/inherited: the fork parent's entries through `throughSeq`. */
export const InheritedHistorySchema = z.object({
  entries: z.array(HistoryEntrySchema).max(HISTORY_PAGE_SIZE),
  nextAfterSeq: NextAfterSeqSchema,
});
export type InheritedHistory = z.infer<typeof InheritedHistorySchema>;

/** GET /agents/:agentId/run: the deep agent record the run started from and its brief. */
export const DeepAgentRunViewSchema = z.object({
  origin: RunOriginSchema,
  brief: z.object({
    question: z.string().min(1),
    boundaries: z.string(),
    result: z.string(),
  }),
});
export type DeepAgentRunView = z.infer<typeof DeepAgentRunViewSchema>;

/**
 * One task of a session's list (Contract «`GET /api/agents/:agentId/tasks`»): its number in the session counts
 * from 1 and is never reused.
 */
export const SessionTaskViewSchema = z.object({
  id: z.number().int().positive(),
  subject: z.string().min(1),
  description: z.string().min(1),
  progressLabel: z.string().min(1).nullable(),
  status: SessionTaskStatusSchema,
});
export type SessionTaskView = z.infer<typeof SessionTaskViewSchema>;

/**
 * Status of a delegation (deep-agents design-task.md), not of a task of the list: `running` —
 * the subagent's runtime task is queued, running or waiting; `cancelled` — it was stopped.
 */
export const DelegationStatusSchema = z.enum([
  'running',
  'completed',
  'failed',
  'cancelled',
]);
export type DelegationStatus = z.infer<typeof DelegationStatusSchema>;

/** Limits of a delegation row: the item and the answer are cut, the full ones stay in the subagent's history. */
export const DELEGATION_ITEM_MAX_CHARS = 200;
export const DELEGATION_ANSWER_MAX_CHARS = 300;

/**
 * One subagent of the agent's `task` calls: the subagent's session, its assignment (the description or the item) and
 * how it ended.
 */
export const DelegationViewSchema = z.object({
  agentId: z.string().min(1),
  subagent: z.string().min(1),
  item: z.string().max(DELEGATION_ITEM_MAX_CHARS),
  status: DelegationStatusSchema,
  answer: z.string().max(DELEGATION_ANSWER_MAX_CHARS).nullable(),
  reason: z.string().nullable(),
});
export type DelegationView = z.infer<typeof DelegationViewSchema>;

/**
 * GET /agents/:agentId/tasks: the session's tasks by number, empty for a session without a list, and the subagents
 * of its `task` calls in call order, empty for an agent that delegated nothing.
 */
export const AgentTasksViewSchema = z.object({
  tasks: z.array(SessionTaskViewSchema),
  delegations: z.array(DelegationViewSchema),
});
export type AgentTasksView = z.infer<typeof AgentTasksViewSchema>;

// ---------------------------------------------------------------------------------------------------
// Live stream

/**
 * What changed in a conversation, by what the web rereads for it (live-feed design-server.md, KD-3): an agent's
 * records (`entries`, with `agentId`), the conversation's state, its list row, its deletion, or the user's change of
 * one of its documents or the deletion of one of its files (`documents`).
 */
export const LiveChangeKindSchema = z.enum([
  'entries',
  'state',
  'summary',
  'deleted',
  'documents',
]);
export type LiveChangeKind = z.infer<typeof LiveChangeKindSchema>;

/** A fact the user may be told about (KD-4): a decision opened, an answer is ready, a turn failed. */
export const AttentionEventSchema = z.enum(['decision', 'answer', 'failure']);
export type AttentionEvent = z.infer<typeof AttentionEventSchema>;

const LiveChangeEventSchema = z.object({
  type: z.literal('change'),
  data: z.object({
    threadId: z.string().min(1),
    kind: LiveChangeKindSchema,
    agentId: z.string().min(1).optional(),
  }),
});

const LiveAttentionEventSchema = z.object({
  type: z.literal('attention'),
  data: z.object({
    threadId: z.string().min(1),
    event: AttentionEventSchema,
  }),
});

const LiveNoticeEventSchema = z.object({
  type: z.literal('notice'),
  data: NoticeSchema,
});

/**
 * What a part of a running model call is: the answer's text, the model's reasoning, or the raw JSON text of a tool
 * call's arguments.
 */
export const DeltaKindSchema = z.enum(['text', 'reasoning', 'tool_args']);
export type DeltaKind = z.infer<typeof DeltaKindSchema>;

const deltaFields = {
  agentId: z.string().min(1),
  /** The model call the part belongs to: the `generationId` its answer is saved with. */
  generationId: z.string().min(1),
  /**
   * Where the part starts in its text: the text of its kind in the current model call, each kind counting from 0;
   * for `tool_args`, the arguments text of its tool call.
   */
  offset: z.number().int().nonnegative(),
  text: z.string(),
};

/** The data of a `delta` event: a part of the running model call; a `tool_args` part names its call and tool. */
export const LiveDeltaSchema = z.discriminatedUnion('kind', [
  z.object({
    ...deltaFields,
    kind: DeltaKindSchema.exclude(['tool_args']),
  }),
  z.object({
    ...deltaFields,
    kind: z.literal('tool_args'),
    callId: z.string().min(1),
    tool: z.string().min(1),
  }),
]);
export type LiveDelta = z.infer<typeof LiveDeltaSchema>;

/** An event of GET /events: `type` is the SSE event name, `data` its JSON body. */
export const LiveEventSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('ready'), data: z.object({}) }),
  LiveChangeEventSchema,
  LiveAttentionEventSchema,
  LiveNoticeEventSchema,
  z.object({ type: z.literal('delta'), data: LiveDeltaSchema }),
  z.object({ type: z.literal('ping'), data: z.object({}) }),
]);
export type LiveEvent = z.infer<typeof LiveEventSchema>;

/**
 * The data of a `runtime_tree` NOTIFY (KD-1, §Data Model): the task whose row was written and, when the
 * write changed it, the status written.
 */
export const RuntimeTreeSignalSchema = z.object({
  rootId: z.string().min(1),
  taskId: z.string().min(1),
  status: TaskStatusSchema.optional(),
});
export type RuntimeTreeSignal = z.infer<typeof RuntimeTreeSignalSchema>;

/**
 * The data of a `conversation_change` NOTIFY: a ready event for the streams of `ownerId`, whom the writer takes from
 * the row it writes or the step's context, never from a client.
 */
export const ConversationChangeSignalSchema = z.object({
  ownerId: z.string().min(1),
  event: z.discriminatedUnion('type', [
    LiveChangeEventSchema,
    LiveAttentionEventSchema,
    LiveNoticeEventSchema,
  ]),
});
export type ConversationChangeSignal = z.infer<
  typeof ConversationChangeSignalSchema
>;
