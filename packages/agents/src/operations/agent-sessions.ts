import type {
  CliChoice,
  CliExecutor,
  Confirmation,
  FileSummary,
  Mention,
  MessageContext,
  MessageTool,
  ForkRefusalReason,
  ModelChoice,
  FormAnswers,
  ProcedureCallView,
  RunOrigin,
  ScheduleMark,
  ToolCallState,
} from '@overture-os/contracts';

import type { PageEntry } from '../session/history';
import type { ImportInvalidReason } from '../session/import-file';
import type { DeepAgentBrief } from '../start/brief';
import type { ToolDisplay } from '../tools/tool';

/**
 * The requests and results of the agent operations over the runtime (design-agents.md, Contract,
 * Security; plan Notes 1, 2): `StartOperations`, `ControlOperations` and `ViewOperations`. Each
 * operation calls a runtime operation with `ownerId` first — it checks the owner — and reads `agent_*`
 * only after it, so another owner's agent answers exactly as a missing one (AC-13.3, NFR-06). Every
 * operation is logged with its ids and outcome.
 */

/** The root of a conversation with a CLI of the user's computer. */
export interface CliStartRequest extends Pick<
  StartRequest,
  'ownerId' | 'prompt' | 'tools' | 'files' | 'mentions' | 'screen' | 'projectId'
> {
  /** The id of the new root, a UUID; a taken one is the runtime's `TASK_EXISTS`. */
  readonly agentId: string;
  /** The version of the CLI's agent and its name, one the user sees, checked by the caller. */
  readonly versionId: string;
  readonly name: string;
  readonly executor: CliExecutor;
  readonly title: string;
  /** The computer the message was written on: the conversation stays with it. */
  readonly installationId: string;
  readonly choice: CliChoice;
}

/** The root of a conversation (design-runtime.md): it runs the `chat` record, the assistant's the `assistant` one. */
export interface StartRequest {
  /** The id of the new root, a UUID; a new one when absent. A taken id is the runtime's `TASK_EXISTS`. */
  readonly agentId?: string;
  readonly ownerId: string;
  /** The root of the owner's assistant conversation; an ordinary chat when absent. */
  readonly assistant?: true;
  readonly prompt: string;
  readonly description: string;
  /** What the user chose for the conversation's first message: it stays on the root's `task` entry; none when absent. */
  readonly tools?: readonly MessageTool[];
  /** The schedule that starts the conversation: its mark goes to the root's `task` entry (schedules KD-5). */
  readonly schedule?: ScheduleMark;
  /** The files of the first message, the sender's own, checked by the caller (conversation-files DC-1); none when absent. */
  readonly files?: readonly FileSummary[];
  /** The mentions of the first message with their snapshots, made by the caller (composer-context KD-1). */
  readonly mentions?: readonly Mention[];
  /** What the user had open when he sent the first message, checked by the caller; no context when absent. */
  readonly screen?: MessageContext['screen'];
  /** The computer the first message was written on; `null` — the web or a schedule. */
  readonly installationId: string | null;
  /** The conversation's title, written in the transaction that creates the root (schedules KD-6). */
  readonly title?: string;
  /** A tracker delegation opens the conversation: the mark goes into the root's task input (task-tracker KD-4). */
  readonly trackerTask?: true;
  /** The project the conversation starts in, one the owner sees, checked by the caller; outside projects when absent. */
  readonly projectId?: string;
  /**
   * The model and reasoning level the user chose in the first message, checked by the caller (turn-context KD-2);
   * absent — the model of the start chain and `off`.
   */
  readonly choice?: ModelChoice;
}

/**
 * Where a fork ends (improvements design-server.md, KD-6): through the message `throughSeq`, or before the user's
 * message `seq`, which the fork gets as `text` with its tools and the files of that message, and answers.
 */
export type ForkBoundary =
  | { readonly kind: 'through'; readonly throughSeq: number }
  | {
      readonly kind: 'edit';
      readonly seq: number;
      readonly text: string;
      readonly tools: readonly MessageTool[];
      /** The edited text's mentions with their snapshots, made anew by the caller (composer-context DC-4). */
      readonly mentions: readonly Mention[];
      /** What the user had open when he sent the edit, checked by the caller. */
      readonly screen: MessageContext['screen'];
      /** The computer the edit was made on; `null` — the web. */
      readonly installationId: string | null;
      /** The files of the snapshots of the mentions and of the open document: they join the files the edit keeps. */
      readonly snapshotFiles: readonly FileSummary[];
    };

/** A fork of the owner's conversation; the whole one without a boundary. */
export interface ForkRequest {
  readonly threadId: string;
  readonly ownerId: string;
  readonly boundary?: ForkBoundary;
}

/** An import of an export file into a new conversation of the owner (history-organisation KD-6, Flow 4). */
export interface ImportRequest {
  readonly ownerId: string;
  /** The export file as the route received it. */
  readonly text: string;
  /** The mark the web adds to the source's title, trimmed. */
  readonly titleSuffix: string;
}

/**
 * The import's outcome: the new conversation with what it holds, the text is no export file, or a file inside it is
 * larger than the current limit of a conversation file — the first such file. Nothing is made but the first.
 */
export type ImportResult =
  | {
      readonly kind: 'imported';
      readonly threadId: string;
      readonly entries: number;
      readonly documents: number;
      readonly files: number;
    }
  | { readonly kind: 'invalid'; readonly reason: ImportInvalidReason }
  | {
      readonly kind: 'file_too_large';
      readonly fileName: string;
      readonly limitMb: number;
    };

/**
 * A fork of the owner's conversation (create-and-test design-fork.md, Flow 1): the new one, why not now,
 * `not_a_message` — the boundary names no entry it may end at — or `empty_edit` — an edit without text of a message
 * without files (conversation-files DC-3); nothing is made but the first.
 */
export type ForkResult =
  | { readonly kind: 'forked'; readonly threadId: string }
  | { readonly kind: 'refused'; readonly reason: ForkRefusalReason }
  | { readonly kind: 'not_a_message' }
  | { readonly kind: 'empty_edit' };

export interface AgentRef {
  readonly agentId: string;
  readonly ownerId: string;
}

export interface SendRequest extends AgentRef {
  readonly text: string;
  /** What the user chose for the message (KD-4): the model and the history get it with the text; none when absent. */
  readonly tools?: readonly MessageTool[];
  /** The schedule that sends the message: only the history gets it (schedules KD-5). */
  readonly schedule?: ScheduleMark;
  /** The user's personal assistant passes the user's words on: the message says so to the model and in the feed. */
  readonly fromAssistant?: true;
  /** The message's files, the sender's own, checked by the caller (conversation-files KD-2); none when absent. */
  readonly files?: readonly FileSummary[];
  /** The message's mentions with their snapshots, made by the caller (composer-context KD-1); none when absent. */
  readonly mentions?: readonly Mention[];
  /** The conversation, its project and what the user had open, checked by the caller; none when absent. */
  readonly context?: MessageContext;
  /** The computer the message was written on; `null` — the web or a schedule. */
  readonly installationId: string | null;
}

/** A run of a deep agent (`DeepAgentRunView` of `packages/contracts`). */
export interface DeepAgentRun {
  /** The deep agent the run started from, at the version it runs on. */
  readonly origin: RunOrigin;
  readonly brief: DeepAgentBrief;
}

export interface HistoryRequest extends AgentRef {
  /** Entries with a greater `seq`; 0 by default. */
  readonly afterSeq?: number;
  /** At most this many entries. */
  readonly limit: number;
}

/**
 * A window of the user's history (live-feed KD-5): the last `limit` shown entries, the `limit` before `beforeSeq`,
 * or the `limit` after `afterSeq`; at most one of the two numbers.
 */
export interface HistoryWindowRequest extends AgentRef {
  readonly beforeSeq?: number;
  readonly afterSeq?: number;
  readonly limit: number;
}

/** A window of shown entries in order, and whether shown entries exist before its first one. */
export interface HistoryWindow {
  readonly entries: AgentHistoryEntry[];
  readonly hasOlder: boolean;
}

export interface ResolveConfirmationRequest {
  readonly decisionId: string;
  readonly ownerId: string;
  /** The computer the user answers on; `null` — the web. */
  readonly installationId: string | null;
  readonly approve: boolean;
  /** The user's edit of the arguments; only a tool that allows it accepts one. */
  readonly args?: unknown;
  /** The third answer «allow in this conversation»: only with `approve` and only on a changing MCP tool's card. */
  readonly allowInConversation?: true;
  /** The user's answers by the id of a step or a field: only on an `agents.question` card (chat-forms KD-2). */
  readonly answers?: FormAnswers;
  /** The user's own token: only on an `agents.connect` card of a `token` server (personal-token DC-3). */
  readonly token?: string;
  /** What the user says with a refusal: only without `approve`; the agent reads it. */
  readonly comment?: string;
  /** The answer «allow until the reply ends»: only with `approve` and only on a CLI's request that offers it. */
  readonly forSession?: true;
}

/** The agent of a history page, the root of its tree and the client that reads it. */
export interface HistoryTreeRequest extends AgentRef {
  readonly rootId: string;
  /** The computer the client runs on; `null` — the web. */
  readonly installationId: string | null;
}

/** One tool call of a model answer as `history` shows it; an open call carries its state. */
export interface AnswerToolCall extends ToolDisplay {
  readonly callId: string;
  readonly tool: string;
  /** MCP server id; null for built-in and registered tools. */
  readonly server: string | null;
  readonly args: unknown;
  readonly state: ToolCallState;
  readonly procedure?: ProcedureCallView;
  /** The agents the call launched, in launch order (`launchedAgentIds`); absent when it launched none. */
  readonly agentIds?: string[];
}

export type StoredResult = Extract<PageEntry, { kind: 'tool_result' }>;

/**
 * A `tool_result` as `history` shows it: without the started child's id, kept for incident analysis only, and
 * without the skill a `read_skill` read and the tools a call opened, kept for the steps after it.
 */
export type ShownResult = Omit<StoredResult, 'content'> & {
  readonly content: Omit<
    StoredResult['content'],
    'childTaskId' | 'skill' | 'tools' | 'procedureValue'
  >;
};

/**
 * An entry of `history` (design-agents.md, HistoryEntry): as stored, except that each tool call of a
 * `model_answer` and of an `action_call` carries its state, folded from the call's records, which are not entries of
 * their own.
 */
export type AgentHistoryEntry =
  | Exclude<PageEntry, { kind: 'model_answer' | 'action_call' | 'tool_result' }>
  | {
      readonly seq: number;
      readonly kind: 'action_call';
      readonly createdAt: Date;
      readonly content: { readonly call: AnswerToolCall };
    }
  | ShownResult
  | {
      readonly seq: number;
      readonly kind: 'model_answer';
      readonly createdAt: Date;
      readonly content: {
        readonly generationId: string;
        readonly text: string;
        readonly toolCalls: readonly AnswerToolCall[];
        /** The reasoning text only, never the provider metadata (turn-context KD-3); `null` without one. */
        readonly reasoning: string | null;
        readonly firstTokenAt: string | null;
        readonly parentCallId?: string;
      };
    };

/**
 * A confirmation request of a tree in any status (design-chat.md, Confirmation; KD-6): the contract's card by kind,
 * without the record the asking agent started from, its times as dates.
 */
export type AgentConfirmation = AgentCard<Confirmation>;

/** One kind of the card at a time, so `kind` still tells the kinds apart. */
type AgentCard<Card> = Card extends unknown
  ? Omit<Card, 'origin' | 'createdAt' | 'resolvedAt'> & {
      readonly createdAt: Date;
      readonly resolvedAt: Date | null;
    }
  : never;
