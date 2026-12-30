import { z } from 'zod';

import { ProviderRefusalReasonSchema } from '../access/model-providers';

/**
 * Value sets of the agents package (design-agents.md, Contract Definitions). They are exported as
 * values: the CHECK domains of the `agent_*` tables in schema `app` are built from them.
 */

/**
 * Runtime task types of the agents, one per class the runtime launches: an ordinary agent (an agent's record,
 * a deep agent's subagent), a conversation's root, the root of a user's permanent assistant conversation and a deep
 * agent.
 */
export const AGENT_TASK_TYPE = 'agent';
export const CHAT_TASK_TYPE = 'chat';
export const ASSISTANT_TASK_TYPE = 'assistant';
export const DEEP_AGENT_TASK_TYPE = 'deep_agent';
/** Task type of the trainer of one agent: a training's root, or the chat's sub-agent in a test run (self-learning design-training.md, KD-1). */
export const TRAINER_TASK_TYPE = 'trainer';
/**
 * Task type of a nightly review root: one agent reviews its past runs with one user into his memory, on his
 * behalf (daily-learning design-core.md, KD-4).
 */
export const MEMORY_REVIEW_TASK_TYPE = 'memory_review';
/** Task type of an agent whose turns a CLI on the user's computer runs: a conversation's root or a child of one. */
export const CLI_AGENT_TASK_TYPE = 'cli_agent';

/** Every task type that is an agent: such a task has a session and a snapshot in its input. */
export const AGENT_TASK_TYPES: readonly string[] = [
  AGENT_TASK_TYPE,
  CHAT_TASK_TYPE,
  ASSISTANT_TASK_TYPE,
  DEEP_AGENT_TASK_TYPE,
  TRAINER_TASK_TYPE,
  MEMORY_REVIEW_TASK_TYPE,
  CLI_AGENT_TASK_TYPE,
];

/** The roots that are a user's own live conversations: his schedules, files and documents belong to them. */
export const CONVERSATION_TASK_TYPES: readonly string[] = [
  CHAT_TASK_TYPE,
  ASSISTANT_TASK_TYPE,
];

/** The agent types the owner's limit of running agents counts and makes wait: all but the assistant, whose subagents are counted. */
export const LIMITED_AGENT_TASK_TYPES: readonly string[] =
  AGENT_TASK_TYPES.filter((type) => type !== ASSISTANT_TASK_TYPE);
/** What answers in a conversation of an agent: a model the platform calls, or a CLI on the user's computer. */
export const ExecutorSchema = z.enum(['model', 'codex', 'claude_code']);
export type Executor = z.infer<typeof ExecutorSchema>;
export const CliExecutorSchema = ExecutorSchema.exclude(['model']);
export type CliExecutor = z.infer<typeof CliExecutorSchema>;

/** Task type of a code run that outlived its call, a child of the agent that started it: not an agent. */
export const CODE_RUN_TASK_TYPE = 'code_run';

/** Decision kind of a tool call that waits for the user's confirmation. */
export const AGENTS_TOOL_CONFIRMATION = 'agents.tool_confirmation';

/** The own tool an agent asks the user to connect a server with (personal-token KD-2). */
export const CONNECT_SERVER_TOOL = 'connect_server';
/** The tool an agent asks the user questions with (agent-guidance design-server.md, KD-1). */
export const ASK_USER_TOOL = 'ask_user';
/** The main chat's tool that replaces the user's personal instruction (agent-guidance KD-8). */
export const SET_PERSONAL_INSTRUCTIONS_TOOL = 'set_personal_instructions';
/** The main chat's tool that proposes the order of steps of a message sent in plan mode (turn-context KD-4). */
export const PROPOSE_STEPS_TOOL = 'propose_steps';
/** The assistant's tool that reads everything the user has in progress. */
export const LIST_WORK_TOOL = 'list_work';
/** The assistant's tool that reads one item of that work: how far it is and what it cost. */
export const READ_WORK_TOOL = 'read_work';
/** The assistant's tool that passes the user's words to another conversation of theirs. */
export const MESSAGE_CONVERSATION_TOOL = 'message_conversation';
/** The assistant's tool that stops the work of another conversation of the user. */
export const STOP_CONVERSATION_TOOL = 'stop_conversation';
/** The assistant's tool that follows another conversation of the user until its work ends. */
export const FOLLOW_CONVERSATION_TOOL = 'follow_conversation';

/** Kind of a history entry; `platform_message` is read by the model only and never shown to a person. */
export const HistoryEntryKindSchema = z.enum([
  'task',
  'user_message',
  'agent_message',
  'child_report',
  'model_answer',
  'procedure_operation',
  /** A call of a plugin's action by the CLI of the conversation. */
  'action_call',
  'tool_confirmation',
  'tool_decision',
  'tool_sent',
  'tool_result',
  'notice',
  'event',
  'compaction',
  'platform_message',
]);
export type HistoryEntryKind = z.infer<typeof HistoryEntryKindSchema>;

/**
 * Event recorded in history as an entry of kind `event`; `failed` carries its reason, `compaction_failed` its
 * `CompactionFailureReason`. `forked` follows the history a fork copied from its source.
 */
export const HistoryEventSchema = z.enum([
  'interrupted',
  'stopped',
  'stopped_with_parent',
  'continued',
  'failed',
  'compacted',
  'compaction_failed',
  'forked',
]);
export type HistoryEvent = z.infer<typeof HistoryEventSchema>;

/**
 * Why a compaction compacted nothing (context-compaction KD-7, KD-9): empty text, a section heading missing or out of
 * place, or the summary call gave no whole text: the model declined it, its answer was cut off before its end or, for a
 * manual compaction, any error or refusal.
 */
export const CompactionFailureReasonSchema = z.enum([
  'empty_summary',
  'missing_sections',
  'call_failed',
]);
export type CompactionFailureReason = z.infer<
  typeof CompactionFailureReasonSchema
>;

/**
 * Kinds that record the state of one tool call and are keyed by its `callId`. A call is the item of a
 * `model_answer`, or the `call` of an `action_call`; its state is which of these records exist (`foldCalls` of the agents package). A call has at most
 * one record of each kind.
 */
export const CALL_RECORD_KINDS = [
  'procedure_operation',
  'action_call',
  'tool_confirmation',
  'tool_decision',
  'tool_sent',
  'tool_result',
] as const satisfies readonly HistoryEntryKind[];

/** State of a tool call, derived from its records; `done` is a call with a `tool_result`. */
export const ToolCallStateSchema = z.enum([
  'requested',
  'awaiting_confirmation',
  'sending',
  'done',
]);
export type ToolCallState = z.infer<typeof ToolCallStateSchema>;

/** Outcome of a finished tool call. */
export const ToolOutcomeSchema = z.enum([
  'success',
  'empty',
  'tool_error',
  'transport_failure',
  'refused',
  'rejected',
  'interrupted',
  'unknown',
  'auth_required',
  /** A changing call of a training tree, recorded and never sent (self-learning design-training.md KD-3). */
  'recorded',
]);
export type ToolOutcome = z.infer<typeof ToolOutcomeSchema>;

/** Why a started code run ended `interrupted`: the user stopped it, or the server restarted under it. */
export const RunInterruptionSchema = z.enum(['stopped', 'restarted']);
export type RunInterruption = z.infer<typeof RunInterruptionSchema>;

/**
 * Why a call was cut off: the causes of a code run, the time limit of a program on the user's computer, and the end of
 * the answer a background command of a CLI was left with.
 */
export const ToolInterruptionSchema = z.enum([
  ...RunInterruptionSchema.options,
  'timed_out',
  'with_answer',
]);
export type ToolInterruption = z.infer<typeof ToolInterruptionSchema>;

/** Why a tool call was refused (outcome `refused`). */
export const ToolRefusalReasonSchema = z.enum([
  'tool_not_in_definition',
  'no_access',
  /** The administrator turned the tool off on its server (access-levels KD-2). */
  'tool_disabled',
  'not_allowed',
  'depth_limit',
  'model_not_connected',
  'model_not_allowed',
  'model_not_configured',
  /** The catalogue model is disabled, or cannot call tools (model-catalogue KD-4, KD-5). */
  'model_disabled',
  'tools_not_supported',
  ...ProviderRefusalReasonSchema.options,
  'unknown_agent',
  'invalid_arguments',
  'not_callable_from_code',
  'changing_in_read_run',
  'not_in_confirmed_script',
  /** A code run found no free place: the user's or the server's limit of concurrent runs is reached. */
  'code_run_limit',
  'record_unavailable',
  'run_limit',
  'read_only',
  /** The chat changes the user's own record that has holders (deep-agents KD-3). */
  'shared',
  /** A built-in record changed from the chat by a user who is not an administrator (deep-agents KD-3). */
  'admin_only',
  'repeated_call',
  'builtin',
  'name_taken',
  'system_name',
  'server_not_allowed',
  'all_servers_not_allowed',
  'agent_not_visible',
  'version_conflict',
  /** A memory write matched a pattern of the memory check (memory-hygiene KD-4, KD-5). */
  'looks_like_secret',
  'looks_like_instruction',
  /** A memory record is already on another version (memory-hygiene KD-2). */
  'memory_changed',
  /** A changing call in a scheduled run that nobody is there to confirm (improvements design-server.md). */
  'unattended',
  /** A changing call of the root before the user approved its order of steps (turn-context KD-4, FR-03). */
  'plan_not_approved',
  /** The user's words to the assistant wait unread in the agent's queue. */
  'unread_message',
  /** The plugin of the action is off for the user, or deleted. */
  'plugin_off',
  /** An agent of the user's computer starts only on a message from the desktop app. */
  'desktop_required',
  /** The agent works on another computer of the user. */
  'other_desktop',
  /** The desktop app of that computer is not connected or does not answer. */
  'desktop_offline',
  /** The conversation has no project, or its folder is not chosen on that computer. */
  'folder_not_chosen',
]);
export type ToolRefusalReason = z.infer<typeof ToolRefusalReasonSchema>;

/** What the text of a refusal names: the refused model of a refusal by model. */
export const RefusalDetailSchema = z.object({ model: z.string().min(1) });
export type RefusalDetail = z.infer<typeof RefusalDetailSchema>;

/** The server of a plugin action's pair; a colon never stands in an MCP server's name. */
export function pluginServer(pluginKey: string): string {
  return `plugin:${pluginKey}`;
}

/** An MCP tool or a plugin's action by its server and name: the pair rights and audit know a tool by. */
export const ToolPairSchema = z.object({
  server: z.string().min(1),
  tool: z.string().min(1),
});
export type ToolPair = z.infer<typeof ToolPairSchema>;

/**
 * A pair allowed to a conversation as its owner sees it: `title` — the tool's title from the server or the action's from
 * its plugin's record, `null` when it has none or the tool or its server is no longer in the registry.
 */
export const GrantedToolSchema = ToolPairSchema.extend({
  title: z.string().nullable(),
});
export type GrantedTool = z.infer<typeof GrantedToolSchema>;

/**
 * Why a turn of a CLI ended `interrupted` when the user did not see it stop: the desktop app was closed, it restarted
 * and lost the turn, or the user stopped the turn while the computer was not connected.
 */
export const CliInterruptionSchema = z.enum([
  'desktop_closed',
  'turn_lost',
  'computer_offline',
]);
export type CliInterruption = z.infer<typeof CliInterruptionSchema>;

/** Why the desktop app does not start what the server asks of it. */
export const DesktopRefusalReasonSchema = z.enum([
  /** The app is too old to know the command. */
  'desktop_outdated',
  /** There is no project, or its folder is not chosen on this computer. */
  'folder_not_chosen',
  /** The chosen folder does not open. */
  'folder_unavailable',
  /** This computer lacks a needed program. */
  'program_missing',
]);
export type DesktopRefusalReason = z.infer<typeof DesktopRefusalReasonSchema>;

/** Why a turn of a CLI failed or did not start. */
export const CliFailureReasonSchema = z.enum([
  /** The user is not signed in to the CLI. */
  'cli_sign_in',
  /** The limit of the user's subscription. */
  'cli_limit',
  /** The CLI's provider is overloaded. */
  'cli_overloaded',
  /** A payment, or a suspended account. */
  'cli_billing',
  /** The version of the CLI does not fit. */
  'cli_outdated',
  /** The user's own hook of the CLI blocked the message. */
  'cli_hook_blocked',
  /** The session of the CLI is gone, archived, of another folder or open in another program. */
  'cli_session_missing',
  /** Any other failure of the CLI. */
  'cli_failed',
  ...DesktopRefusalReasonSchema.options,
  /** The desktop app is not connected or does not answer. */
  'desktop_offline',
]);
export type CliFailureReason = z.infer<typeof CliFailureReasonSchema>;

/**
 * Why an agent failed by itself (`failureReason` of its view): its turn limit, the provider, or a refusal
 * of the access gate. `provider_*` name a provider state or rejection; `context_overflow` — the history does
 * not fit the model's context window even after compaction; `model_refused` — the model declined to answer the
 * messages of the turn, and they are not sent to it again; `empty_answer` — the model gave neither text nor a call where
 * the turn needed its answer; `answer_limit` — the model reached its output limit before it wrote a text or a call, its
 * reasoning took the whole limit; `compaction_failed` — the history could not be
 * compacted (context-compaction KD-7); `model_error` is any other provider error. The runtime's own reasons are `RuntimeFailureReason`.
 */
export const AgentFailureReasonSchema = z.enum([
  'turn_limit',
  'model_error',
  ...ProviderRefusalReasonSchema.options,
  'provider_key_rejected',
  'provider_unavailable',
  'provider_tools_rejected',
  'context_overflow',
  'model_refused',
  'empty_answer',
  'answer_limit',
  'compaction_failed',
  'owner_disabled',
  'quota_exhausted',
  'model_not_connected',
  'model_not_allowed',
  'no_models_allowed',
  /** The catalogue model is disabled, or cannot call tools; a retry after the catalogue is fixed goes on (model-catalogue KD-4, KD-5). */
  'model_disabled',
  'tools_not_supported',
  ...CliFailureReasonSchema.options,
]);
export type AgentFailureReason = z.infer<typeof AgentFailureReasonSchema>;

/** Built-in tool that runs a model-written script (design-code-execution.md, RunCodeArgs). */
export const RUN_CODE_TOOL = 'run_code';
/** The trainer's trial run of a draft script (self-learning design-training.md, trainer tools). */
export const TRY_SCRIPT_TOOL = 'try_script';

const MAX_SCRIPT_BYTES = 64 * 1024;

/**
 * What hides a script's code from the user (KD-9): direction overrides and isolates
 * (U+202A–U+202E, U+2066–U+2069), zero-width characters (U+200B–U+200D, U+2060, U+FEFF), and the
 * line terminators a browser draws inside a line (U+2028, U+2029, a CR not followed by LF) — code
 * after one of them in a `//` comment runs, while the card shows it as part of the comment. CRLF is allowed.
 */
const HIDDEN_CHARACTER =
  /[\u202A-\u202E\u2066-\u2069\u200B-\u200D\u2060\uFEFF\u2028\u2029]|\r(?!\n)/;

function codePointLabel(character: string): string {
  const codePoint = character.codePointAt(0) ?? 0;
  return `U+${codePoint.toString(16).toUpperCase().padStart(4, '0')}`;
}

function utf8Bytes(text: string): number {
  return new TextEncoder().encode(text).length;
}

/** The code of a run: of `run_code` and of a saved script alike (self-learning design-scripts.md, KD-1). */
export const ScriptCodeSchema = z
  .string()
  .min(1)
  .superRefine((script, ctx) => {
    const bytes = utf8Bytes(script);
    if (bytes > MAX_SCRIPT_BYTES) {
      ctx.addIssue({
        code: 'custom',
        message: `script is ${bytes} bytes in UTF-8; the limit is ${MAX_SCRIPT_BYTES}`,
      });
    }
    const hidden = HIDDEN_CHARACTER.exec(script);
    if (hidden) {
      ctx.addIssue({
        code: 'custom',
        message: `script contains the hidden character ${codePointLabel(hidden[0])}; remove it or write it as an escape`,
      });
    }
  });

/** The name of a saved script, and of an app's function. */
export const ScriptNameSchema = z
  .string()
  .max(48)
  .regex(/^[A-Za-z][A-Za-z0-9_]*$/);

/**
 * The `files` of a tool call (conversation-files KD-6, KD-7): ids of the caller's files, at most 20. Any string is
 * taken, so an id the caller does not see answers "file not found", not an argument error.
 */
export const ToolFileIdsSchema = z.array(z.string().min(1)).max(20);

/** Arguments of `run_code`; a violation is refused as `invalid_arguments`, like any tool's arguments. */
export const RunCodeArgsSchema = z.object({
  description: z.string().min(1).max(300),
  class: z.enum(['read', 'write']),
  script: ScriptCodeSchema,
  /** Text files whose texts the script reads from `input`, by id (conversation-files KD-7). */
  files: ToolFileIdsSchema.optional(),
});
export type RunCodeArgs = z.infer<typeof RunCodeArgsSchema>;

/** The prefix of a script's tool name: a saved script's and a skill's script's (KD-4, plugins design-skills.md KD-5). */
export const SCRIPT_TOOL_PREFIX = 'script__';

/** The name of a saved procedure tool of a deep agent's version. */
export const PROCEDURE_TOOL_PREFIX = 'procedure__';

export function procedureToolName(name: string): string {
  return `${PROCEDURE_TOOL_PREFIX}${name}`;
}

export function procedureNameOf(
  tool: string,
  server: string | null,
): string | null {
  return server === null && tool.startsWith(PROCEDURE_TOOL_PREFIX)
    ? tool.slice(PROCEDURE_TOOL_PREFIX.length)
    : null;
}

/** The script's name of a call of a saved script, without the prefix; null for any other call. */
export function scriptNameOf(
  tool: string,
  server: string | null,
): string | null {
  return server === null && tool.startsWith(SCRIPT_TOOL_PREFIX)
    ? tool.slice(SCRIPT_TOOL_PREFIX.length)
    : null;
}

/** The call runs code: `run_code`, `try_script` or a saved script; an MCP server may name a tool the same. */
export function isCodeRunCall(tool: string, server: string | null): boolean {
  return (
    server === null &&
    (tool === RUN_CODE_TOOL ||
      tool === TRY_SCRIPT_TOOL ||
      scriptNameOf(tool, server) !== null)
  );
}

/** Arguments of a saved script's tool: `input` reaches the script as the global `input`. */
export const ScriptToolArgsSchema = z.object({
  input: z
    .unknown()
    .optional()
    .refine(
      (input) =>
        input === undefined ||
        utf8Bytes(JSON.stringify(input)) <= MAX_SCRIPT_BYTES,
      { message: `input is over ${MAX_SCRIPT_BYTES} bytes as JSON` },
    ),
});

/**
 * `content` of the confirmation request of a `write` run: the "Can call" list in display order (KD-10) and, for a
 * saved script of an agent or a skill, the script itself; the code of `run_code` is in the call's arguments.
 */
export const RunCodeConfirmationContentSchema = z.object({
  canCall: z.array(z.object({ name: z.string(), changes: z.boolean() })),
  script: z.object({ description: z.string(), code: z.string() }).optional(),
});
export type RunCodeConfirmationContent = z.infer<
  typeof RunCodeConfirmationContentSchema
>;

/** Status of an agent for the user, derived from the runtime task status and the session marks. */
export const AgentStatusSchema = z.enum([
  'working',
  'awaiting_confirmation',
  'interrupted',
  'completed',
  'failed',
  'stopped',
]);
export type AgentStatus = z.infer<typeof AgentStatusSchema>;

/** Kinds of inbox messages the agents package sends; `child_finished` comes from the runtime. */
export const AgentMessageKindSchema = z.enum([
  'user_message',
  'agent_message',
  'interrupt',
  /** Wakes a failed root to run its turn again; writes no history entry (turn-context KD-5). */
  'retry',
  /** Wakes an idle root to compact its history at the user's command; writes no history entry (context-compaction KD-8). */
  'compact',
  /**
   * A subagent opened its first card: it waits for the user. Sent to its direct parent, written there as a
   * `notice` (turn-context KD-6).
   */
  'child_waiting',
  /** A followed conversation tells the assistant's root what happened in it; written there as a `notice`. */
  'conversation_news',
]);
