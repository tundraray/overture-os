import type {
  ChatCatalogModel,
  McpAppRefusalReason,
  ModelPrice,
  ModelReasoningLevel,
  ToolOutcome,
  ToolPair,
  ToolRefusalReason,
} from '@overture-os/contracts';
import type { FailReason } from '@overture-os/code-runner';

import type { CallOrigin } from './session/call-state';
import type { ToolGrant } from './session/history-entries';

/** A tool the gate is asked about: its server, its name and its effective class (access-levels KD-4). */
export interface GateTool {
  readonly server: string;
  readonly tool: string;
  readonly readOnly: boolean;
}

/**
 * The user's tool rights; the check needs no database once the grants are read. It is asked only of a tool
 * the admin left on: a switched-off one is refused before it.
 */
export type ToolAccess =
  | { readonly kind: 'owner_disabled' }
  | {
      readonly kind: 'allowed';
      readonly allows: (tool: GateTool) => boolean;
    };

/** Why a model call is refused (design-access.md). */
export type ModelRefusalReason =
  | 'owner_disabled'
  | 'quota_exhausted'
  | 'model_not_connected'
  | 'model_not_allowed'
  | 'no_models_allowed'
  /** The catalogue model is disabled, or cannot call tools (model-catalogue KD-4, KD-5). */
  | 'model_disabled'
  | 'tools_not_supported';

/**
 * Whether the user may call the model now: an allowed call carries the catalogue price and what the model can
 * do — a model without reasoning levels goes without reasoning (model-catalogue KD-1).
 */
export type ModelVerdict =
  | {
      readonly kind: 'allowed';
      readonly price: ModelPrice;
      /** The reasoning levels the model supports, ascending; empty — it does not reason. */
      readonly reasoningLevels: readonly ModelReasoningLevel[];
      /** The model sees images: image bytes go into the call (conversation-files KD-4). */
      readonly vision: boolean;
      /** The model reads PDF files. */
      readonly pdfInput: boolean;
      /** The longest answer in tokens; `null` — not set (model-catalogue KD-7). */
      readonly maxOutputTokens: number | null;
      /** The context window in tokens, the step's compaction threshold; `null` — not set. */
      readonly contextWindowTokens: number | null;
    }
  | {
      readonly kind: 'refused';
      readonly reason: ModelRefusalReason;
      /** Set for `quota_exhausted`: the month's spend, the quota and the UTC month `YYYY-MM`. */
      readonly spentUsd?: number;
      readonly quotaUsd?: number;
      readonly month?: string;
    };

/**
 * Whether a call of the default embedding model may run (design-core.md, `AccessGate.embedding`): no right and
 * no quota is read. An allowed call carries the model, its input price and the dimensions of its vectors.
 */
export type EmbeddingVerdict =
  | {
      readonly kind: 'allowed';
      readonly model: string;
      readonly inputUsdPerMTok: number;
      readonly dimensions: number;
    }
  | {
      readonly kind: 'refused';
      /** `model_disabled` — the default embedding model is disabled (model-catalogue KD-4). */
      readonly reason:
        'owner_disabled' | 'model_not_configured' | 'model_disabled';
    };

/**
 * Rights, quotas, the model catalogue and the default models as the agents see them (design-access.md,
 * ADR-0015; design-core.md KD-5, KD-6). The upper part provides it as `ACCESS_GATE`; the package
 * reads no environment.
 */
export interface AccessGate {
  tools(ownerId: string): Promise<ToolAccess>;
  /**
   * `payerId` — who pays for the call (`ModelCallRequest.payerId`); `null` — the platform (a nightly review): the
   * rights are checked, the user's quota is not.
   */
  model(
    ownerId: string,
    model: string,
    payerId: string | null,
  ): Promise<ModelVerdict>;
  /** The id of the default chat model, or `null` while none is chosen. */
  defaultChatModel(): Promise<string | null>;
  /** `ownerId` `null` — the platform's own call, written to the ledger with no owner. */
  embedding(ownerId: string | null): Promise<EmbeddingVerdict>;
  /** The enabled chat models the user's rights allow now, in catalogue order: the trainer's `list_models`. */
  chatModels(ownerId: string): Promise<readonly ChatCatalogModel[]>;
  /** Whether the user may train the agents they own now. */
  mayTrainOwnAgents(ownerId: string): Promise<boolean>;
}

/** A refused tool or model call in the shape of the API audit log's `access_denied` record. */
export interface AccessDeniedEntry {
  readonly kind: 'access_denied';
  readonly actor: string;
  readonly objectType: 'tool' | 'model';
  /** `<server>/<tool>` for a tool, the model id for a model. */
  readonly objectId: string;
  readonly outcome: 'rejected';
  readonly reason: string;
}

/**
 * An MCP call whose arguments the model got wrong — invalid for the tool's schema or a repeat of the same call: kept
 * apart from `access_denied`.
 */
export interface ToolCallRefusedEntry {
  readonly kind: 'tool_call_refused';
  readonly actor: string;
  readonly objectType: 'tool';
  /** `<server>/<tool>`. */
  readonly objectId: string;
  readonly outcome: 'rejected';
  readonly reason: ToolRefusalReason;
}

/**
 * A closed call of a plugin's action, whoever made it: written in the transaction of its `tool_result`, with the same
 * outcome. A press refused before its call began and a read of the plugin's screen have no `tool_result`, and their
 * record is written on its own.
 */
export interface PluginActionCallEntry {
  readonly kind: 'plugin_action_call';
  readonly actor: string;
  readonly objectType: 'tool';
  /** `plugin:<key>/<action>`. */
  readonly objectId: string;
  readonly outcome: ToolOutcome;
  /** Set for `refused`. */
  readonly reason?: ToolRefusalReason;
  readonly after: {
    readonly callId: string;
    /**
     * Where the call's line of the feed is and who made the call; a read of a screen has none and names its app.
     */
    readonly place:
      | {
          readonly threadId: string;
          readonly agentId: string;
          readonly source: CallOrigin['kind'];
        }
      | { readonly appId: string };
    /** The arguments, their secrets masked. */
    readonly args: unknown;
    /** What decided a changing action: the user's answer to its card or a permission; `null` — neither. */
    readonly basis: ActionCallBasis | null;
  };
}

export type ActionCallBasis = { readonly kind: 'decision' } | ToolGrant;

/** The record of an ended call of a plugin's action; the caller has masked its arguments. */
export function pluginActionCallEntry({
  ownerId,
  pair,
  outcome,
  reason,
  ...after
}: {
  readonly ownerId: string;
  readonly pair: ToolPair;
  readonly outcome: ToolOutcome;
  readonly reason: ToolRefusalReason | undefined;
} & PluginActionCallEntry['after']): PluginActionCallEntry {
  return {
    kind: 'plugin_action_call',
    actor: ownerId,
    objectType: 'tool',
    objectId: `${pair.server}/${pair.tool}`,
    outcome,
    ...(reason === undefined ? {} : { reason }),
    after,
  };
}

/** Stands in for a secret (a token, a key) in an audit before/after: `AuditLog` writes `secret_changed` for its field name. */
export const SECRET_MARK = 'changed';

/** The audit actor of a change no user made: a token the server rejected. */
export const SYSTEM_ACTOR = 'system';

/**
 * A personal token saved, replaced or removed (personal-token KD-5, DC-5): `actor` is the user or `system` after
 * the server rejected it; `before`/`after` is `null` when there was no token or there is none now.
 */
export interface McpTokenChangedEntry {
  readonly kind: 'mcp_token_changed';
  readonly actor: string;
  readonly objectType: 'mcp_server';
  /** The server's name. */
  readonly objectId: string;
  readonly before: { readonly token: typeof SECRET_MARK } | null;
  readonly after: { readonly token: typeof SECRET_MARK } | null;
  readonly outcome: 'saved' | 'removed';
}

/**
 * A tool call of an MCP App's widget that the rights let through (chat-forms KD-6, Security Considerations): how
 * the call ended, without its arguments or result. A refused one is an `access_denied` record.
 */
export interface McpAppToolCallEntry {
  readonly kind: 'mcp_app_tool_call';
  readonly actor: string;
  readonly objectType: 'tool';
  /** `<server>/<tool>`. */
  readonly objectId: string;
  readonly outcome:
    'success' | 'tool_error' | 'transport_failure' | 'auth_required';
}

/**
 * A store operation of an open app: how it ended, without the
 * collection's data.
 */
export interface AppStoreCallEntry {
  readonly kind: 'app_store_call';
  readonly actor: string;
  readonly objectType: 'app';
  /** `<appId>/<operation>`. */
  readonly objectId: string;
  readonly outcome: 'success' | 'failed';
}

/**
 * An open app's MCP call the rights refused before the server got it:
 * why, with the call's arguments masked.
 */
export interface AppToolDeniedEntry {
  readonly kind: 'access_denied';
  readonly actor: string;
  readonly objectType: 'app';
  /** `<appId>/<server>/<tool>`. */
  readonly objectId: string;
  readonly outcome: 'rejected';
  readonly reason: McpAppRefusalReason;
  readonly after: Record<string, unknown>;
}

/** An open app's MCP call the rights let through: how it ended, with its arguments masked, without its result. */
export interface AppToolCallEntry {
  readonly kind: 'app_tool_call';
  readonly actor: string;
  readonly objectType: 'app';
  /** `<appId>/<server>/<tool>`. */
  readonly objectId: string;
  readonly outcome: McpAppToolCallEntry['outcome'];
  readonly after: Record<string, unknown>;
}

/**
 * A function run of an open app: how it ended and why the run stopped,
 * without its input, result or code.
 */
export interface AppFunctionCallEntry {
  readonly kind: 'app_function_call';
  readonly actor: string;
  readonly objectType: 'app';
  /** `<appId>/<function>`. */
  readonly objectId: string;
  readonly outcome: 'success' | 'failed';
  /** The executor's reason the run stopped; absent for a function that returned. */
  readonly reason?: FailReason;
}

/** A pair joined a conversation's permission or left it: one record per change of the list. */
export interface ConversationGrantEntry {
  readonly kind: 'conversation_grant';
  readonly actor: string;
  readonly objectType: 'conversation';
  readonly objectId: string;
  readonly before: ToolPair | null;
  readonly after: ToolPair | null;
  readonly outcome: 'granted' | 'revoked';
}

/** The record of a change of a conversation's permission by its owner. */
export function conversationGrantEntry(
  outcome: ConversationGrantEntry['outcome'],
  change: {
    readonly ownerId: string;
    readonly rootId: string;
    readonly pair: ToolPair;
  },
): ConversationGrantEntry {
  const granted = outcome === 'granted';
  return {
    kind: 'conversation_grant',
    actor: change.ownerId,
    objectType: 'conversation',
    objectId: change.rootId,
    before: granted ? null : change.pair,
    after: granted ? change.pair : null,
    outcome,
  };
}

/** A start of paid work of the trainer: a test run names its conversation, a training its agent. */
export interface TrainingStartEntry {
  readonly kind: 'training_start';
  readonly actor: string;
  readonly objectType: 'conversation' | 'library_record';
  readonly objectId: string;
  readonly after: { readonly trainingId: string };
  readonly outcome: 'ok';
}

/** A record the agents write to the audit. */
export type AuditRecord =
  | AccessDeniedEntry
  | ToolCallRefusedEntry
  | PluginActionCallEntry
  | McpTokenChangedEntry
  | ConversationGrantEntry
  | TrainingStartEntry
  | McpAppToolCallEntry
  | AppStoreCallEntry
  | AppToolDeniedEntry
  | AppToolCallEntry
  | AppFunctionCallEntry;

/**
 * Writes an audit record; supplied by the upper part together with the gate. A refusal is written on its own,
 * a token change, a change of a conversation's permission, a start of the trainer and a call of a plugin's action join
 * the transaction open around them.
 */
export type AccessAudit = (entry: AuditRecord) => Promise<void>;

/** A model or tool call stopped because the owner is disabled or unknown; the call does not start. */
export class OwnerDisabledError extends Error {
  override readonly name = 'OwnerDisabledError';
  readonly code = 'OWNER_DISABLED';

  constructor(readonly ownerId: string) {
    super(`Owner ${ownerId} is disabled or unknown`);
  }
}

/** `completeText` has no model to call: no default chat model is chosen (DC-3); the call does not start. */
export class ModelNotConfiguredError extends Error {
  override readonly name = 'ModelNotConfiguredError';
  readonly reason = 'model_not_configured';

  constructor() {
    super('No default chat model is chosen');
  }
}

/** A model call outside any task refused by the gate for a reason other than a disabled owner; the call does not start. */
export class ModelRefusedError extends Error {
  override readonly name = 'ModelRefusedError';

  constructor(
    readonly reason: ModelRefusalReason,
    message: string,
  ) {
    super(message);
  }
}
