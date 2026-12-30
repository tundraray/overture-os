import {
  CliFailureDetailShape,
  AgentStatusSchema,
  AppRefSchema,
  CalledActionSchema,
  ConversationNewsSchema,
  HistoryEventSchema,
  ToolOutcomeSchema,
  DocumentRefSchema,
  type FileSummary,
  FileSummarySchema,
  type Mention,
  MentionSchema,
  type MessageContext,
  MessageContextSchema,
  MessageToolSchema,
  RefusalDetailSchema,
  ScheduleMarkSchema,
  ToolInterruptionSchema,
  ToolRefusalReasonSchema,
  ToolSourceSchema,
  TrainingRoundSchema,
  type HistoryEntryKind,
} from '@overture-os/contracts';
import { z } from 'zod';

/** How a child agent ended, as its parent learns it from `child_finished`. */
const ChildEndSchema = AgentStatusSchema.extract([
  'completed',
  'failed',
  'stopped',
]);

/**
 * One reasoning part of a model answer as stored (turn-context KD-3, Data Model `messages.content`): its text, the
 * provider metadata it goes back with (Anthropic's signature) or `null`, and the catalogue id of the model that
 * wrote it — the part goes back only to that model.
 */
const ReasoningPartSchema = z.object({
  text: z.string(),
  providerMetadata: z
    .record(z.string(), z.record(z.string(), z.json()))
    .nullable(),
  model: z.string().min(1),
});

/**
 * The place of one part in a model answer, without its content: that is the next one of `reasoning`, the next `length`
 * characters of `text`, or the next one of `toolCalls`.
 */
const AnswerPartSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('reasoning') }),
  z.object({
    kind: z.literal('text'),
    length: z.number().int().positive(),
  }),
  z.object({ kind: z.literal('tool_call') }),
]);
export type AnswerPart = z.infer<typeof AnswerPartSchema>;

/**
 * The permission a call went by without a card, or with the third answer of one (improvements design-server.md,
 * Data Model): a schedule's, with its id, or the conversation's.
 */
export const ToolGrantSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('schedule'), scheduleId: z.string().min(1) }),
  z.object({ kind: z.literal('conversation') }),
]);
export type ToolGrant = z.infer<typeof ToolGrantSchema>;

/** The skill and the version a successful `read_skill` call read (plugins design-skills.md, «`read_skill`»). */
export const SkillReadSchema = z.object({
  skillId: z.string().min(1),
  versionId: z.string().min(1),
});
export type SkillRead = z.infer<typeof SkillReadSchema>;

/** One tool call: of a model answer, where its place in `toolCalls` is its position, of a procedure or of a CLI. */
const AnswerCallSchema = z.object({
  callId: z.string(),
  tool: z.string(),
  /** MCP server id; null for built-in and registered tools. */
  server: z.string().nullable(),
  args: z.unknown(),
  /** The plugin and the title of the called action; absent for every other call. */
  action: CalledActionSchema.optional(),
  /**
   * The user's computer an action that runs there goes to, chosen when the call is made and never changed; absent
   * without one and on every other call.
   */
  installationId: z.uuid().optional(),
});
export type AnswerCall = z.infer<typeof AnswerCallSchema>;

/** A call of a plugin's action by a CLI: it always names its plugin and title. */
export const ActionCallSchema = AnswerCallSchema.required({ action: true });
export type ActionCall = z.infer<typeof ActionCallSchema>;

/** A checked operation's projection, persisted with its ordinary tool result. */
const ProcedureValueSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('valid'),
    fields: z.record(z.string(), z.json()),
  }),
  z.object({ kind: z.literal('invalid'), reason: z.string().min(1) }),
]);
export type ProcedureValue = z.infer<typeof ProcedureValueSchema>;

/** One part of the state the model is told, under its constant key: a task list, an instruction, a skill. */
const StateSectionSchema = z.object({
  key: z.string().min(1),
  text: z.string().min(1),
});
export type StateSection = z.infer<typeof StateSectionSchema>;

/**
 * One tool as the model sees it, the same form in the start of a request, in the result that opened the tool and in
 * the request itself. The schema of the arguments is JSON Schema as JSON text: a text keeps the order of its keys
 * wherever it is stored.
 */
const AgentToolDefinitionSchema = z.object({
  name: z.string().min(1),
  description: z.string(),
  schema: z.string().min(1),
});
export type AgentToolDefinition = Readonly<
  z.infer<typeof AgentToolDefinitionSchema>
>;

/** A tool of the list a request goes with. */
const RequestToolSchema = AgentToolDefinitionSchema.extend({
  /** A tool result of the history opened it; `false` — the list holds it for the agent itself. */
  loaded: z.boolean(),
});
export type RequestTool = Readonly<z.infer<typeof RequestToolSchema>>;

/**
 * The start every request of a conversation repeats word for word (`conversations.request_start`): the tools in the
 * order they are sent, the constant prompt, then the sections in order.
 */
export const RequestStartSchema = z.object({
  tools: z.array(RequestToolSchema),
  prompt: z.string(),
  sections: z.array(StateSectionSchema),
  /** The zone the send times of messages are shown in from the start of the request. */
  timeZone: z.string().min(1),
  /** `seq` of the last history entry when the start was built; 0 without one. */
  seq: z.number().int().nonnegative(),
});
export type RequestStart = z.infer<typeof RequestStartSchema>;

/** The files of a message without the one that holds the snapshot of the document the user had open. */
export function filesWithoutOpenDocument(message: {
  readonly files: readonly FileSummary[];
  readonly context: MessageContext | null;
}): FileSummary[] {
  const { files, context } = message;
  const snapshotId =
    context?.screen.kind === 'document' ? context.screen.fileId : null;
  return files.filter((file) => file.id !== snapshotId);
}

/** The files the user attached to a message himself: its files without the snapshots of what it refers to. */
export function attachedFiles(message: {
  readonly files: readonly FileSummary[];
  readonly mentions: readonly Mention[];
  readonly context: MessageContext | null;
}): FileSummary[] {
  const snapshotIds = new Set(message.mentions.map(({ fileId }) => fileId));
  return filesWithoutOpenDocument(message).filter(
    (file) => !snapshotIds.has(file.id),
  );
}

/**
 * The content of a history entry by its kind (design-agents.md, Contract «HistoryEntry»): the `content`
 * of an `messages` row. A tool call is an item of its `model_answer`; what happened to it are the
 * later call records with its `callId` (`CALL_RECORD_KINDS`), and its state is which of them exist
 * (`foldCalls`). Nothing is updated in place.
 */
export const HistoryContentSchemas = {
  /**
   * The task text; the agent's first own entry. At a conversation's root it keeps its first message's tools, the
   * mark of the schedule that started it (schedules KD-5) and when it was sent: the start operation's time; a
   * subagent's `sentAt` is `null` (turn-context KD-1).
   */
  task: z.object({
    text: z.string(),
    /** What the user chose for the message, empty without any: its records (design-runtime.md KD-4) and plan mode. */
    tools: z.array(MessageToolSchema),
    schedule: ScheduleMarkSchema.nullable(),
    /** The user's words, passed on by their personal assistant; absent on every other message. */
    fromAssistant: z.literal(true).optional(),
    sentAt: z.iso.datetime().nullable(),
    /** The message's attachments, empty without any (conversation-files KD-2); the file tree query reads them. */
    files: z.array(FileSummarySchema),
    /** The message's mentions with their snapshots, empty without any (composer-context KD-1). */
    mentions: z.array(MentionSchema),
    /** What the user had open when he sent the message; `null` — it was sent without a context. */
    context: MessageContextSchema.nullable(),
    /**
     * The computer the assignment came from: an installation of the desktop app, `null` — the web or a schedule. Absent
     * from an assignment an agent wrote.
     */
    installationId: z.uuid().nullable().optional(),
  }),
  /**
   * A message of the user, with what he chose for it and the mark
   * of the schedule that sent it; `null` for one typed by hand. `sentAt` — when its queue row was inserted, not
   * when the agent took it (turn-context KD-1).
   */
  user_message: z.object({
    text: z.string(),
    /** What the user chose for the message, empty without any: its records (design-runtime.md KD-4) and plan mode. */
    tools: z.array(MessageToolSchema),
    schedule: ScheduleMarkSchema.nullable(),
    /** The user's words, passed on by their personal assistant; absent on every other message. */
    fromAssistant: z.literal(true).optional(),
    sentAt: z.iso.datetime().nullable(),
    /** The message's attachments, empty without any (conversation-files KD-2); the file tree query reads them. */
    files: z.array(FileSummarySchema),
    /** The message's mentions with their snapshots, empty without any (composer-context KD-1). */
    mentions: z.array(MentionSchema),
    /** What the user had open when he sent the message; `null` — it was sent without a context. */
    context: MessageContextSchema.nullable(),
    /** The computer the message was written on: an installation of the desktop app, `null` — the web or a schedule. */
    installationId: z.uuid().nullable(),
  }),
  /** A message of the parent agent. */
  agent_message: z.object({ text: z.string(), agentId: z.string() }),
  /** A child's report: written when the runtime delivers `child_finished`. */
  child_report: z.object({
    agentId: z.string(),
    description: z.string(),
    status: ChildEndSchema,
    reason: z.string().nullable(),
    /** The failure's text, cut to 1 000 characters (KD-6); `null` unless the child failed. */
    message: z.string().nullable(),
    /** The report text; none when the child ended without one. */
    text: z.string().nullable(),
    /** The report document of a completed deep agent; `null` for any other child. */
    document: DocumentRefSchema.nullable(),
    toolCalls: z.number().int().nonnegative(),
    durationMs: z.number().int().nonnegative(),
  }),
  /**
   * A model answer: its text, the calls it requested, in order, and its reasoning parts — absent when the answer
   * had none (turn-context KD-3). `parts` is there only when the model did not write them in the usual order:
   * reasoning, text, calls.
   */
  model_answer: z.object({
    /** The model call that wrote the answer: the id its streamed parts carried. */
    generationId: z.string().min(1),
    text: z.string(),
    toolCalls: z.array(AnswerCallSchema),
    reasoning: z.array(ReasoningPartSchema).optional(),
    parts: z.array(AnswerPartSchema).optional(),
    /** When the first chunk of the answer arrived, ISO 8601 in UTC; `null` when it was not recorded (chat-elements KD-4). */
    firstTokenAt: z.iso.datetime().nullable(),
    /** The `cli_agent` call whose sub-agent answered: not an answer of the conversation; absent for every other answer. */
    parentCallId: z.string().min(1).optional(),
  }),
  /** A call opened by the procedure's code, rather than a model answer. */
  procedure_operation: z.object({
    procedureCallId: z.string().min(1),
    operationId: z.string().min(1),
    call: AnswerCallSchema,
  }),
  /** A call of a plugin's action by the CLI of the conversation. */
  action_call: z.object({ call: ActionCallSchema }),
  /**
   * The call was put before the user: written in the commit that asks the question (`effects.ask`, KD-3)
   * and ends the step; `questionId` — the question's task.
   */
  tool_confirmation: z.object({
    callId: z.string(),
    questionId: z.string(),
    /**
     * The card parks only its own call and the conversation goes on; absent for a card that holds the agent. The model's
     * messages are built by it, also in a fork, whose own cards may hold.
     */
    parked: z.literal(true).optional(),
  }),
  /**
   * The user's decision, written by the step that consumed it; `args` — the edited arguments, if any; `grant` —
   * whose permission sent the call (improvements design-server.md KD-3), absent when the user decided alone.
   */
  tool_decision: z.object({
    callId: z.string(),
    approved: z.boolean(),
    args: z.unknown().optional(),
    grant: ToolGrantSchema.optional(),
    /** The CLI's request was allowed until its reply ends. */
    forSession: z.literal(true).optional(),
  }),
  /**
   * The intent of a call sent once — a confirmed one or a code run — committed before it goes out: a call with
   * this record and no result may have reached its server and is never sent again. `args` — the
   * arguments sent when the user edited them; otherwise the answer's went out.
   */
  tool_sent: z.object({
    callId: z.string(),
    startedAt: z.iso.datetime(),
    args: z.unknown().optional(),
    /** The subagent tasks of an accepted `task` call, in its order: awaited children of its step. */
    taskIds: z.array(z.string()).optional(),
  }),
  /** The result of one tool call: the record that closes it. */
  tool_result: z.object({
    callId: z.string(),
    tool: z.string(),
    /** MCP server id; null for built-in and registered tools. */
    server: z.string().nullable(),
    args: z.unknown(),
    outcome: ToolOutcomeSchema,
    refusalReason: ToolRefusalReasonSchema.nullable(),
    /** What the refusal's text names; `null` when it names nothing. */
    refusalDetail: RefusalDetailSchema.nullable(),
    text: z.string().nullable(),
    procedureValue: ProcedureValueSchema.optional(),
    /** Script output of a `run_code` call: `null` when the run failed, absent for other tools. */
    output: z.string().nullable().optional(),
    /**
     * Why a started code run, a program on the user's computer or a background command of a CLI was cut off; absent for
     * every other call.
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
    /**
     * The agent a `start_agent` call started, or the subagent of a single `task` call — the final subagent's
     * answer is read through it (deep-agents/design-task.md KD-6); absent for other calls.
     */
    childTaskId: z.string().optional(),
    /**
     * The skill and the version a successful `read_skill` call read: a call runs the scripts of the skill by it,
     * never by its name again; absent for other calls. Not shown to the web.
     */
    skill: SkillReadSchema.optional(),
    /**
     * The tools a successful `load_tools` or `read_skill` call opened, as they were described then; absent when it
     * opened none. The tools the start of the request holds for the agent itself are not among them. Not shown to the web.
     */
    tools: z.array(AgentToolDefinitionSchema).min(1).optional(),
    /** The file a `save_file` call saved (conversation-files KD-2, DC-10); `null` for every other call. */
    file: FileSummarySchema.nullable(),
    /** The `ui://` widget the listing of the called MCP tool named (chat-forms KD-5); absent for every other call. */
    resourceUri: z.string().optional(),
    /** The app a successful `create_app` or `edit_app` call saved; absent for every other call. */
    app: AppRefSchema.optional(),
    /** The call's sources by ascending number; empty without any (chat-elements KD-1). */
    sources: z.array(ToolSourceSchema),
  }),
  /** A message of the package's code to the model, such as a refusal to finish. */
  notice: z.object({
    text: z.string(),
    /** The final subagent whose completed report the notice asks for, when its absence is the reason (deep-agents AC-05.1). */
    missingReport: z.string().min(1).optional(),
    /** The outcome of a training round (trainer-continue design-server.md, KD-7); `null` — nothing to improve. */
    trainingRound: TrainingRoundSchema.nullable().optional(),
    /** The chat goes on from the cut-off answer right before this notice; absent for other notices. */
    goesOn: z.literal(true).optional(),
    /** What a conversation the assistant follows told it; absent for other notices. */
    news: ConversationNewsSchema.optional(),
    /** The notice asks a deep agent for its report document; absent for other notices. Not shown to the web. */
    asksReport: z.literal(true).optional(),
    /** The background script whose end the notice tells; absent for other notices. Not shown to the web. */
    scriptId: z.string().min(1).optional(),
  }),
  /** A lifecycle event; `failed` carries its reason and the model of the failed call (turn-context KD-8); a runtime failure and the others — `model: null`. */
  event: z.object({
    event: HistoryEventSchema,
    /** The failure's reason, or a `CliInterruption` of `interrupted`. */
    reason: z.string().nullable(),
    /** Only on the `failed` of a CLI's turn. */
    ...CliFailureDetailShape,
    model: z.string().nullable(),
    /** `true` on the `compaction_failed` of a manual compaction; absent on every other event (context-compaction KD-9). */
    manual: z.literal(true).optional(),
  }),
  /** A summary that replaces for the model every entry through `throughSeq` (KD-7). */
  compaction: z.object({
    summary: z.string(),
    throughSeq: z.number().int().nonnegative(),
    /** The preview length of the tail's tool results, or `null` when the tail is shown verbatim (context-compaction KD-5). */
    tailPreviewChars: z.number().int().min(1).nullable(),
  }),
  /**
   * What changed in the state after the request start, for the model only: it holds the owner's instruction and
   * memory, so no person and no other agent reads it.
   */
  platform_message: z.object({
    sections: z
      .array(
        StateSectionSchema.extend({
          /** The section exists no more; `text` says so. */
          gone: z.boolean(),
        }),
      )
      .min(1),
    /** The zone the send times are shown in from here on; `null` when the message does not tell about the zone. */
    timeZone: z.string().min(1).nullable(),
  }),
} as const satisfies Record<HistoryEntryKind, z.ZodType>;

export type HistoryContent<K extends HistoryEntryKind> = z.infer<
  (typeof HistoryContentSchemas)[K]
>;

/** One entry of an agent's history: append-only, `seq` grows within the session (Invariant 5). */
export type HistoryEntry = {
  readonly [K in HistoryEntryKind]: {
    readonly seq: number;
    readonly kind: K;
    readonly createdAt: Date;
    readonly content: HistoryContent<K>;
  };
}[HistoryEntryKind];

/** The promoted `call_id` column of an entry: the call a call record is about, `null` for any other kind. */
export function callIdOf(
  content: HistoryContent<HistoryEntryKind>,
): string | null {
  if ('call' in content) return content.call.callId;
  return 'callId' in content ? content.callId : null;
}

/**
 * The entries without the calls the model did not make, an operation of a procedure or an action a CLI called: neither
 * the opening nor any record after it.
 */
export function withoutInnerCalls<
  T extends Pick<HistoryEntry, 'kind' | 'content'>,
>(entries: readonly T[]): T[] {
  const inner = new Set(
    entries.flatMap(({ kind, content }) =>
      kind === 'procedure_operation' || kind === 'action_call'
        ? [callIdOf(content)]
        : [],
    ),
  );
  return entries.filter((entry) => {
    const id = callIdOf(entry.content);
    return id === null || !inner.has(id);
  });
}
