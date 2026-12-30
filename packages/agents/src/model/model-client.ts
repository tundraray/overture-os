import { randomUUID } from 'node:crypto';

import type { Logger } from '@overture-os/common';
import {
  type AgentFailureReason,
  type DeltaKind,
  type FileSummary,
  type ModelCallPurpose,
  modelProvider,
  type ProviderRefusalReason,
  type ReasoningLevel,
  sentReasoningLevel,
} from '@overture-os/contracts';
import {
  type CallUsage,
  CLOCK,
  type Clock,
  TokenLedger,
} from '@overture-os/runtime';
import { Inject, Injectable, Optional } from '@nestjs/common';

import {
  type AccessAudit,
  type AccessDeniedEntry,
  type AccessGate,
  ModelNotConfiguredError,
  ModelRefusedError,
  type ModelVerdict,
  OwnerDisabledError,
} from '../access-gate';
import {
  ACCESS_AUDIT,
  ACCESS_GATE,
  AGENT_TURN_CLIENT,
  AGENTS_LOGGER,
  ON_TEXT_DELTA,
} from '../agents.tokens';
import { ConversationFiles } from '../files/conversation-files';
import type { RequestTool } from '../session/history-entries';
import {
  base64Size,
  type FileDelivery,
  fileDeliveries,
  type FileModel,
  fileLine,
} from './file-parts';
import { providerAdapter } from './providers/adapters';
import {
  AgentsProviders,
  type ProviderConnection,
} from './providers/provider-registry';
import {
  type AgentToolCall,
  type AgentTurnCall,
  type AgentTurnGeneration,
  type AgentTurnMessage,
  type AgentTurnModelClient,
  type ReasoningPart,
  isAnswerLimitError,
  ProviderStreamError,
  STREAM_CLOSED,
  type SentTurnMessage,
  type StreamTurnOptions,
  type UserContentPart,
} from './mastra-turn';
import { withReasoningOf, withToolReferences } from './provider-messages';
import {
  classifyRejection,
  type ProviderError,
  type ProviderRejectionReason,
} from './provider-rejection';
import { tokensOfBytes, utf8Bytes } from './token-estimate';

/**
 * The output limit of a call to a model the catalogue gives no limit (model-catalogue PRD Constraints, KD-4).
 */
const DEFAULT_MAX_OUTPUT_TOKENS = 16_000;

/**
 * The output limit of the model by its verdict, or the default for a model without one or a refused one (KD-4);
 * the compaction step's answer room is this limit (context-compaction KD-3).
 */
export function outputLimitOf(verdict: ModelVerdict): number {
  return (
    (verdict.kind === 'allowed' ? verdict.maxOutputTokens : null) ??
    DEFAULT_MAX_OUTPUT_TOKENS
  );
}

/**
 * One part of an agent's model call: `kind` — the answer's text, the reasoning or a tool
 * call's arguments, which name the call and its tool; `offset` — where the part starts in its text: the text of its
 * kind in the call, each kind counting from 0, or the arguments text of its tool call. Parts are not stored anywhere.
 */
export type TextDelta = {
  readonly ownerId: string;
  readonly rootId: string;
  readonly agentId: string;
  /** The model call the part belongs to: the `generationId` of its answer. */
  readonly generationId: string;
  readonly offset: number;
  readonly text: string;
} & (
  | { readonly kind: Exclude<DeltaKind, 'tool_args'> }
  | {
      readonly kind: 'tool_args';
      readonly callId: string;
      readonly tool: string;
    }
);

/** The receiver of text parts provided as `ON_TEXT_DELTA`; its failure is logged and never breaks the step. */
export type OnTextDelta = (delta: TextDelta) => void;

/** One model call of an agent session. */
export interface ModelCallRequest {
  readonly ownerId: string;
  /** The root of the agent's tree: the hook's receiver finds the conversation by it. */
  readonly rootId: string;
  /** The agent's id (its task). */
  readonly taskId: string;
  /** The definition's name: the id of the request agent Mastra builds. */
  readonly agentName: string;
  /** The session's model (`anthropic/…`), an id of the model catalogue (Invariant 6). */
  readonly model: string;
  /**
   * The level the step runs on (turn-context KD-2); the call reasons at it only when the catalogue marks the model.
   * Which reasoning parts of the messages go back is decided by the level and the provider (`withReasoningOf`).
   */
  readonly reasoning: ReasoningLevel;
  /** The system text, sent as it is. */
  readonly instructions: string;
  /** The history of the session. */
  readonly messages: readonly AgentTurnMessage[];
  /** A user message of this call only, sent after the history (`AgentTurnCall.temporaryMessage`). */
  readonly temporaryMessage?: string;
  /** The ids of the calls the conversation holds (`AgentTurnCall.takenCallIds`). */
  readonly takenCallIds?: readonly string[];
  /** The list the request goes with; how a loaded tool is sent is the provider's matter (`toolReferences`). */
  readonly tools: readonly RequestTool[];
  /** Whether the text parts go to `onTextDelta`: an answer of the agent does, a compaction summary does not. */
  readonly streamsText: boolean;
  /** The step's signal: a cancel ends the call with an exception. */
  readonly signal: AbortSignal;
  readonly logger: Logger;
  /**
   * The owner of the call's ledger row (`ToolCaller.payerId`); `null` — the platform pays (a nightly review): the
   * user's rights are checked, his quota is not, and the ledger row has no owner.
   */
  readonly payerId: string | null;
  /** What the ledger row says the call was spent on. */
  readonly purpose: ModelCallPurpose;
  /** The gate's verdict on `model` for this call, asked once by the step: a refusal starts no call. */
  readonly verdict: ModelVerdict;
}

/** A one-off text of the model outside any task, such as a conversation title. */
export interface CompleteTextRequest {
  readonly ownerId: string;
  /** The system block of the call. */
  readonly system: string;
  /** The one user message. */
  readonly prompt: string;
  /**
   * The output limit of an answer without reasoning; a call that reasons takes the model's limit instead, as the
   * reasoning shares it with the answer (KD-4).
   */
  readonly maxOutputTokens: number;
  /** A cancel ends the call with an exception. */
  readonly signal: AbortSignal;
}

/** The model answered; its call is in the token ledger as `modelCallId`. */
export interface ModelAnswer {
  readonly kind: 'answer';
  readonly text: string;
  /** The reasoning parts of the answer, with the provider metadata and the model id they go back with (KD-3). */
  readonly reasoning: readonly ReasoningPart[];
  readonly toolCalls: readonly AgentToolCall[];
  /** The order the model wrote the parts in; absent for the usual one (`AgentTurnGeneration.parts`). */
  readonly parts?: AgentTurnGeneration['parts'];
  readonly usage: CallUsage;
  readonly modelCallId: string;
  /** The id every part of this answer carried, made before the request; the history keeps it with the answer. */
  readonly generationId: string;
  /**
   * When the first part of the answer of any kind (text, reasoning, tool call arguments) arrived, ISO 8601 in UTC
   * by the client's clock (chat-elements KD-4); `null` — no part arrived.
   */
  readonly firstTokenAt: string | null;
  /**
   * The model did not finish the answer: the provider ended it at the output length limit or closed the stream
   * (`CUT_OFF_REASONS`). Not a model error: the caller decides what a cut answer means.
   */
  readonly cutOff: boolean;
}

/**
 * Why a model call failed on the provider's side: its state before the request, its rejection (KD-2), a refusal of the
 * model, or an output limit spent before the answer began.
 */
export type ModelFailureReason = Extract<
  AgentFailureReason,
  | 'model_error'
  | ProviderRefusalReason
  | 'provider_key_rejected'
  | 'provider_unavailable'
  | 'provider_tools_rejected'
  | 'context_overflow'
  | 'model_refused'
  | 'answer_limit'
>;

/**
 * The provider is not ready (no request was sent), or it rejected the one request (improvements KD-5).
 * Not a refusal of rights: nothing is audited (DC-10).
 */
export interface ModelError {
  readonly kind: 'model_error';
  readonly reason: ModelFailureReason;
  /** The provider's name, the first part of the model id. */
  readonly provider: string;
  /** The provider's status; `null` — no request, a network failure, a timeout or an answer that is a refusal. */
  readonly statusCode: number | null;
}

/** A refusal of the access gate for a model call. */
export type ModelRefusal = Extract<ModelVerdict, { readonly kind: 'refused' }>;

/** `AccessGate` refused the model call: it did not start (KD-4). */
export interface ModelNotStarted {
  readonly kind: 'not_started';
  readonly verdict: ModelRefusal;
}

export type ModelCallResult = ModelAnswer | ModelError | ModelNotStarted;

/** The `access_denied` record of a refused model call (KD-6). */
export function modelDeniedEntry(
  ownerId: string,
  model: string,
  refusal: ModelRefusal,
): AccessDeniedEntry {
  return {
    kind: 'access_denied',
    actor: ownerId,
    objectType: 'model',
    objectId: model,
    outcome: 'rejected',
    reason: refusal.reason,
  };
}

/** Why a model call did not start, in words for the failure and the logs; amounts in USD. */
export function modelRefusalMessage(
  ownerId: string,
  model: string,
  refusal: ModelRefusal,
): string {
  switch (refusal.reason) {
    case 'owner_disabled':
      return `Owner ${ownerId} is disabled or unknown`;
    case 'quota_exhausted':
      return (
        `The ${refusal.month} quota of ${refusal.quotaUsd} USD for model ${model} ` +
        `is spent (${refusal.spentUsd} USD)`
      );
    case 'model_not_connected':
      return `Model ${model} is not in the model catalogue`;
    case 'model_not_allowed':
      return `Model ${model} is not allowed to owner ${ownerId}`;
    case 'no_models_allowed':
      return `Owner ${ownerId} has no models allowed`;
    case 'model_disabled':
      return `Model ${model} is disabled in the model catalogue`;
    case 'tools_not_supported':
      return `Model ${model} cannot call tools`;
  }
}

/** The log fields of a refusal: the reason, and the spend, quota and month of a spent quota. */
export function refusalFields(refusal: ModelRefusal): Record<string, unknown> {
  return refusal.reason === 'quota_exhausted'
    ? {
        reason: refusal.reason,
        spentUsd: refusal.spentUsd,
        quotaUsd: refusal.quotaUsd,
        month: refusal.month,
      }
    : { reason: refusal.reason };
}

/**
 * The message of a `model_error` failure: the model, the provider, the reason and the last status — never the
 * request or the provider's body, which only the log carries.
 */
export function modelErrorMessage(model: string, error: ModelError): string {
  if (error.reason === 'model_refused')
    return `Model ${model} declined to answer what it was asked: ask it in other words`;
  const status =
    error.statusCode === null ? '' : `, status ${error.statusCode}`;
  return `Model ${model} of provider ${error.provider} failed: ${error.reason}${status}`;
}

/** The chat's reason of a failed request: a provider error without a name of its own is the chat's `model_error`. */
function chatReason(
  reason: ProviderRejectionReason | 'answer_limit',
): ModelFailureReason {
  return reason === 'provider_error' ? 'model_error' : reason;
}

/** The provider's connection when it is ready to take the request. */
interface Connected {
  readonly kind: 'connected';
  readonly connection: ProviderConnection;
}

/** The receivers of the text, reasoning and tool-arguments parts of one request. */
type PartReceivers = Pick<
  StreamTurnOptions,
  'onText' | 'onReasoning' | 'onToolArgs'
>;

/** What one model request sends; `onText` gets its text parts, `onReasoning` its reasoning parts. */
interface SentRequest extends PartReceivers {
  readonly call: AgentTurnCall;
  readonly signal: AbortSignal;
  readonly logger: Logger;
  /** Writes the ledger row of the request at the verdict's price. */
  readonly record: (usage: CallUsage) => Promise<{ readonly callId: string }>;
}

/**
 * The state of a running agent call: the text it has streamed so far, when its first part of any kind arrived, and
 * the signal of its step.
 */
interface HeldCall {
  readonly generationId: string;
  text: string;
  firstTokenAt: Date | null;
  readonly signal: AbortSignal;
}

/**
 * What a running agent call has written so far (chat-elements KD-4): its text and when its first part arrived. A
 * call with text has had a first part, so the time is always there.
 */
export interface PartialText {
  readonly generationId: string;
  readonly text: string;
  /** ISO 8601 in UTC. */
  readonly firstTokenAt: string;
}

/** How many references to tools the results of the messages carry. */
function referenceCount(messages: readonly SentTurnMessage[]): number {
  return messages
    .flatMap((message) => (message.role === 'tool' ? message.results : []))
    .reduce((sum, { references }) => sum + (references?.length ?? 0), 0);
}

/** The answer of the provider with the id of its ledger row, or the provider's error. */
type Generated =
  | {
      readonly kind: 'generated';
      readonly generation: AgentTurnGeneration;
      readonly callId: string;
      readonly durationMs: number;
    }
  | ModelError;

/**
 * The bytes of a request: the instructions, the messages (the temporary one included) and the tools with the JSON
 * Schemas of their arguments.
 */
function requestBytes(call: AgentTurnCall): number {
  const tools = call.tools.map(({ name, description }) => [name, description]);
  const schemaBytes = call.tools.reduce(
    (sum, { schema }) => sum + utf8Bytes(schema),
    0,
  );
  // A file's bytes count as the base64 the request carries; they are never serialized here.
  let fileBytes = 0;
  const messages = call.messages.map((message) =>
    message.role !== 'user' || typeof message.content === 'string'
      ? message
      : {
          ...message,
          content: message.content.map((part) => {
            if (part.type !== 'file') return part;
            fileBytes += base64Size(part.data.byteLength);
            return { ...part, data: null };
          }),
        },
  );
  return (
    utf8Bytes(call.instructions) +
    utf8Bytes(JSON.stringify([messages, tools])) +
    schemaBytes +
    utf8Bytes(call.temporaryMessage ?? '') +
    fileBytes
  );
}

/** One attachment of a call as the rule of kind resolved it: with its bytes only when they go to the model. */
interface ResolvedFile {
  readonly file: FileSummary;
  readonly delivery: FileDelivery;
  readonly data?: Uint8Array;
}

/** The attachments the call's user messages refer to, in message order, oldest first. */
function fileRefsOf(messages: readonly AgentTurnMessage[]): FileSummary[] {
  return messages.flatMap((message) =>
    message.role !== 'user' || typeof message.content === 'string'
      ? []
      : message.content.flatMap((part) =>
          part.type === 'file_ref' ? [part.file] : [],
        ),
  );
}

/**
 * Each attachment by the rule of kind (conversation-files KD-4, DC-7): the bytes of the files the rule lets through
 * are read by `read`, once per file; a file that cannot be read gets its line with the reason, and the call goes on.
 */
async function resolveFiles(
  files: readonly FileSummary[],
  rule: FileModel & {
    readonly read: (fileId: string) => Promise<Uint8Array | undefined>;
  },
): Promise<ResolvedFile[]> {
  const deliveries = fileDeliveries(files, rule);
  const reads = new Map<string, Promise<Uint8Array | undefined>>();
  return Promise.all(
    files.map(async (file, index): Promise<ResolvedFile> => {
      const delivery = deliveries[index];
      if (delivery === undefined)
        throw new Error(`no delivery of file ${file.id}`);
      if (delivery.kind !== 'bytes') return { file, delivery };
      const read = reads.get(file.id) ?? rule.read(file.id);
      reads.set(file.id, read);
      const data = await read;
      return data === undefined
        ? { file, delivery: { kind: 'withheld', reason: 'not_readable' } }
        : { file, delivery, data };
    }),
  );
}

/** The messages with each file reference replaced by its line and, when it goes as bytes, its file part after it. */
function withResolvedFiles(
  messages: readonly AgentTurnMessage[],
  resolved: readonly ResolvedFile[],
): SentTurnMessage[] {
  const queue = [...resolved];
  const partsOf = (): UserContentPart[] => {
    const one = queue.shift();
    if (one === undefined) throw new Error('a file reference has no delivery');
    const { file, delivery, data } = one;
    const line: UserContentPart = {
      type: 'text',
      text: fileLine(file, delivery),
    };
    return data === undefined
      ? [line]
      : [
          line,
          { type: 'file', data, mediaType: file.mediaType, name: file.name },
        ];
  };
  return messages.map((message): SentTurnMessage => {
    if (message.role !== 'user') return message;
    const { content } = message;
    if (typeof content === 'string') return { role: 'user', content };
    return {
      role: 'user',
      content: content.flatMap((part) =>
        part.type === 'file_ref' ? partsOf() : [part],
      ),
    };
  });
}

/**
 * The usage of a request that did not finish: the provider reports usage only when the stream finishes,
 * so the row is an estimate — the whole request as uncached input, everything the model streamed
 * (text, reasoning and tool calls' arguments) as output.
 */
function estimatedUsage(sentBytes: number, streamedBytes: number): CallUsage {
  return {
    inputTokens: tokensOfBytes(sentBytes),
    outputTokens: tokensOfBytes(streamedBytes),
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
  };
}

/** The finish reasons of an answer that ended before its end: at the output length limit, or with its stream closed. */
const CUT_OFF_REASONS: ReadonlySet<string | undefined> = new Set([
  'length',
  STREAM_CLOSED,
]);

/** The bytes of what the model wrote: its text, its reasoning and its tool calls' arguments. */
function answerBytes(generation: AgentTurnGeneration): number {
  const reasoning = generation.reasoning.reduce(
    (sum, part) => sum + utf8Bytes(part.text),
    0,
  );
  const args = generation.toolCalls.reduce(
    (sum, call) =>
      sum + utf8Bytes(call.unparsedArgs ?? JSON.stringify(call.args)),
    0,
  );
  return utf8Bytes(generation.text) + reasoning + args;
}

/**
 * An answer's usage as the provider reported it: every count it gave is kept, and only a count it left at zero (the turn
 * client reports a missing count as zero) is estimated — the input by the request's UTF-8 bytes, the output by
 * `answerBytes`. `estimated` names the counts the estimate filled.
 */
function withEstimatedCounts(
  generation: AgentTurnGeneration,
  sentBytes: number,
): {
  readonly generation: AgentTurnGeneration;
  readonly estimated: readonly ('inputTokens' | 'outputTokens')[];
} {
  const reported = generation.usage;
  const usage = {
    ...reported,
    inputTokens: reported.inputTokens || tokensOfBytes(sentBytes),
    outputTokens:
      reported.outputTokens || tokensOfBytes(answerBytes(generation)),
  };
  const estimated = (['inputTokens', 'outputTokens'] as const).filter(
    (count) => usage[count] !== reported[count],
  );
  return {
    generation: estimated.length === 0 ? generation : { ...generation, usage },
    estimated,
  };
}

/**
 * Whether the provider bills a request that did not finish — the one place that decides. It does once the
 * answer began (a text part arrived before the failure, whatever the failure is), and when a cancel cut a
 * request that was sent. It does not when the provider rejected the request before any output: an HTTP
 * error answer (429, 5xx, 529) or a network failure before the stream, which is what an `AI_APICallError`
 * without a text part is — also when a cancel arrived at the same moment.
 */
function isBilled(cut: {
  readonly answerBegan: boolean;
  readonly aborted: boolean;
  readonly providerError: ProviderError | null;
}): boolean {
  return cut.answerBegan || (cut.aborted && cut.providerError === null);
}

/**
 * The only place the package calls the model (KD-6). The model wrapper of KD-6 and KD-3: one streamed
 * request through the turn client, never repeated — a provider error ends the call (improvements KD-5) —
 * and one token ledger row when the request is billed, by its own statement, so it stays when the step is
 * lost. An answered request is recorded with the provider's usage; one cut by a cancel, or by a failure
 * after its answer began, with an estimate, so a call interrupted before its answer ends still counts
 * against the quota. A request the provider rejected before any output is not billed and leaves no row
 * (`isBilled`); a failed request whose provider reported usage is recorded with it (model-catalogue KD-5). Each
 * text and reasoning part of an agent's answer goes to `onTextDelta` with its kind and its running `offset`, and the
 * text of the running answer with the time of its first part is held by task until the call ends (`partialOf`,
 * runtime-fixes KD-2, chat-elements KD-4).
 */
@Injectable()
export class ModelClient {
  /** The package logger: `completeText` runs outside any step. */
  private readonly logger: Logger;
  /** The state of each running agent call whose parts go to the feed, by task (KD-2). */
  private readonly heldCalls = new Map<string, HeldCall>();

  constructor(
    /** The seam of the model: Mastra in production, a scripted double in tests (plan Notes 9). */
    @Inject(AGENT_TURN_CLIENT)
    private readonly turnClient: AgentTurnModelClient,
    @Inject(TokenLedger) private readonly ledger: Pick<TokenLedger, 'record'>,
    @Inject(AGENTS_LOGGER) logger: Logger,
    /**
     * Asked by `completeText` for its default chat model (`defaultChatModel`) and its verdict: a refused
     * call does not start (KD-4). An agent's call comes with its step's verdict.
     */
    @Inject(ACCESS_GATE)
    private readonly access: Pick<AccessGate, 'model' | 'defaultChatModel'>,
    /** The provider's connection, read after the verdict on every call, never kept (KD-2, ADR-0019). */
    @Inject(AgentsProviders)
    private readonly providers: Pick<AgentsProviders, 'readyConnection'>,
    /** Gets the `access_denied` record of a refused title (KD-6); a step's refusal is audited by the step. */
    @Inject(ACCESS_AUDIT) private readonly audit: AccessAudit,
    /** Times the request for the logs. */
    @Inject(CLOCK) private readonly clock: Clock,
    /** Reads the bytes of the attachments the rule of kind sends (conversation-files KD-4). */
    @Inject(ConversationFiles)
    private readonly files: Pick<ConversationFiles, 'bytesOf'>,
    /** Gets every text part of an agent turn; none by default. */
    @Optional()
    @Inject(ON_TEXT_DELTA)
    private readonly onTextDelta?: OnTextDelta,
  ) {
    this.logger = logger.child({ service: 'agents.model' });
  }

  /**
   * Goes with the step's verdict (`request.verdict`): a refusal gives `not_started` with the verdict and
   * the model is not called. Then reads the provider's connection: a provider that is not ready gives
   * `model_error` with its reason, without a request. An answered request is a ledger row, and so is one
   * cut by a cancel or by a failure after its answer began; a request the provider rejected before any
   * output is not.
   */
  async call(request: ModelCallRequest): Promise<ModelCallResult> {
    const { verdict } = request;
    if (verdict.kind === 'refused') {
      request.logger.warn('access gate refused a model call', {
        agentId: request.taskId,
        ownerId: request.ownerId,
        model: request.model,
        payerId: request.payerId,
        ...refusalFields(verdict),
      });
      return { kind: 'not_started', verdict };
    }
    const connected = await this.connectionOf(request.model, request.logger);
    if (connected.kind === 'model_error') return connected;
    // The stored level stays; the call goes on a level of the model (model-catalogue runtime KD-1).
    const reasoning = sentReasoningLevel(
      request.reasoning,
      verdict.reasoningLevels,
    );
    const maxOutputTokens = outputLimitOf(verdict);
    const { reasoningBoundToStart, toolReferences } = providerAdapter(
      connected.connection.kind,
    );
    const messages = await this.withFiles(
      withToolReferences(
        withReasoningOf(request.messages, {
          model: request.model,
          reasoning,
          boundToStart: reasoningBoundToStart,
        }),
        toolReferences,
      ),
      {
        request,
        vision: verdict.vision,
        pdf: verdict.pdfInput,
        connection: connected.connection,
      },
    );
    const sentAt = this.clock.now().getTime();
    const {
      sent: result,
      firstTokenAt,
      generationId,
    } = await this.holdingCall(request, (receivers) =>
      this.generate({
        call: {
          purpose: 'agent_turn',
          agentName: request.agentName,
          model: request.model,
          connection: connected.connection,
          instructions: request.instructions,
          messages,
          temporaryMessage: request.temporaryMessage,
          takenCallIds: request.takenCallIds,
          tools: request.tools,
          maxOutputTokens,
          reasoning,
        },
        signal: request.signal,
        logger: request.logger,
        ...receivers,
        record: (usage) =>
          this.ledger.record({
            // The platform's spend has no owner: no user's month counts it.
            ownerId: request.payerId,
            taskId: request.taskId,
            model: request.model,
            price: verdict.price,
            usage,
            purpose: request.purpose,
          }),
      }),
    );
    if (result.kind === 'model_error') return result;
    const { generation, callId, durationMs } = result;
    const { usage } = generation;
    const cutOff = CUT_OFF_REASONS.has(generation.finishReason);
    // The level and the number of reasoning parts; never their text (turn-context Security).
    request.logger.info('model call answered', {
      model: request.model,
      firstTokenMs:
        firstTokenAt === null ? null : firstTokenAt.getTime() - sentAt,
      provider: connected.connection.name,
      reasoning,
      requestedReasoning: request.reasoning,
      maxOutputTokens,
      reasoningParts: generation.reasoning.length,
      deferredTools: toolReferences
        ? request.tools.filter(({ loaded }) => loaded).length
        : 0,
      toolReferences: referenceCount(messages),
      callId,
      ...usage,
      toolCalls: generation.toolCalls.length,
      finishReason: generation.finishReason,
      cutOff,
      durationMs,
    });
    return {
      kind: 'answer',
      text: generation.text,
      reasoning: generation.reasoning,
      toolCalls: generation.toolCalls,
      parts: generation.parts,
      usage,
      modelCallId: callId,
      generationId,
      firstTokenAt: firstTokenAt?.toISOString() ?? null,
      cutOff,
    };
  }

  /**
   * One call of the default chat model (`AccessGate.defaultChatModel`) without tools and outside any task:
   * the same verdict, provider readiness, single request and cancel as `call`, a ledger row without
   * `taskId`, no text parts to the hook. No default chat model rejects with `ModelNotConfiguredError`
   * before anything else. A provider that is not ready or rejects the request rejects with an error that
   * names the reason, and so does a stream closed before the end of the text. A
   * refused call rejects before the call: a disabled owner with `OwnerDisabledError`, any other refusal
   * with `ModelRefusedError` after its `access_denied` record.
   */
  async completeText(request: CompleteTextRequest): Promise<string> {
    const logger = this.logger.child({ ownerId: request.ownerId });
    // Every refusal below is the caller's error to handle (the conversation title logs it, DC-7, DC-3).
    const model = await this.access.defaultChatModel();
    if (model === null) {
      logger.warn('completeText refused: no default chat model', {
        reason: 'model_not_configured',
      });
      throw new ModelNotConfiguredError();
    }
    const verdict = await this.access.model(
      request.ownerId,
      model,
      request.ownerId,
    );
    if (verdict.kind === 'refused') {
      logger.warn('access gate refused a model call', {
        model,
        ...refusalFields(verdict),
      });
      if (verdict.reason === 'owner_disabled')
        throw new OwnerDisabledError(request.ownerId);
      await this.audit(modelDeniedEntry(request.ownerId, model, verdict));
      throw new ModelRefusedError(
        verdict.reason,
        modelRefusalMessage(request.ownerId, model, verdict),
      );
    }
    const connected = await this.connectionOf(model, logger);
    if (connected.kind === 'model_error')
      throw new Error(modelErrorMessage(model, connected));
    // A text completion asks for no reasoning; the rule lifts it to the model's lowest level (runtime KD-3).
    const reasoning = sentReasoningLevel('off', verdict.reasoningLevels);
    // Reasoning shares the limit with the answer, so a call that reasons takes the model's limit (KD-4).
    const maxOutputTokens =
      reasoning === 'off' ? request.maxOutputTokens : outputLimitOf(verdict);
    const result = await this.generate({
      call: {
        purpose: 'complete_text',
        agentName: 'complete-text',
        model,
        connection: connected.connection,
        instructions: request.system,
        messages: [{ role: 'user', content: request.prompt }],
        tools: [],
        maxOutputTokens,
        reasoning,
      },
      signal: request.signal,
      logger,
      onText: () => {},
      record: (usage) =>
        this.ledger.record({
          ownerId: request.ownerId,
          model,
          price: verdict.price,
          usage,
          purpose: 'turn',
        }),
    });
    if (result.kind === 'model_error')
      throw new Error(modelErrorMessage(model, result));
    if (result.generation.finishReason === STREAM_CLOSED)
      throw new Error(`${model} closed its stream before the end of the text`);
    logger.info('model text completed', {
      model,
      provider: connected.connection.name,
      reasoning,
      requestedReasoning: 'off',
      maxOutputTokens,
      callId: result.callId,
      ...result.generation.usage,
      durationMs: result.durationMs,
    });
    return result.generation.text;
  }

  /**
   * The call's messages with their file references resolved by the rule of kind, on the vision and PDF marks of this
   * call's verdict and the thresholds of the provider's kind (conversation-files KD-4, model-catalogue KD-7); the log
   * names each file and how it goes, never its bytes (NFR-01).
   */
  private async withFiles(
    messages: readonly AgentTurnMessage[],
    call: {
      readonly request: ModelCallRequest;
      readonly vision: boolean;
      readonly pdf: boolean;
      readonly connection: ProviderConnection;
    },
  ): Promise<SentTurnMessage[]> {
    const { request, vision, pdf, connection } = call;
    const resolved = await resolveFiles(fileRefsOf(messages), {
      vision,
      pdf,
      limits: providerAdapter(connection.kind).files,
      read: (fileId) => this.files.bytesOf(fileId, request.ownerId),
    });
    if (resolved.length > 0)
      request.logger.info('model call files resolved', {
        taskId: request.taskId,
        model: request.model,
        provider: connection.name,
        vision,
        pdf,
        files: resolved.map(({ file, delivery }) => ({
          id: file.id,
          name: file.name,
          kind: file.kind,
          size: file.size,
          delivery:
            delivery.kind === 'withheld' ? delivery.reason : delivery.kind,
        })),
      });
    return withResolvedFiles(messages, resolved);
  }

  /**
   * The provider's connection read now, after the verdict (KD-2): a provider that is not ready is a
   * `model_error` with its reason and no request — not a refusal of rights, so it is not audited (DC-10).
   */
  private async connectionOf(
    model: string,
    logger: Logger,
  ): Promise<Connected | ModelError> {
    const ready = await this.providers.readyConnection(model);
    if (ready.kind === 'ready')
      return { kind: 'connected', connection: ready.connection };
    const provider = modelProvider(model);
    const { reason } = ready;
    logger.warn('model provider not ready', { model, provider, reason });
    return { kind: 'model_error', reason, provider, statusCode: null };
  }

  /**
   * Sends the one request: an answer, the provider's error, or a cancel (thrown). An answered request
   * leaves one ledger row. A failed one leaves a row with the usage the provider reported, or without it an
   * estimate when `isBilled` says so, or none (model-catalogue KD-5); the failure's reason is read from the
   * original error either way.
   */
  private async generate(sent: SentRequest): Promise<Generated> {
    const sentBytes = requestBytes(sent.call);
    const { connection } = sent.call;
    sent.signal.throwIfAborted();
    const startedAt = this.clock.now().getTime();
    let answerBegan = false;
    let streamedBytes = 0;
    let generation: AgentTurnGeneration;
    try {
      generation = await this.turnClient.streamTurn(sent.call, {
        signal: sent.signal,
        // Only the answer's text counts as a begun answer; reasoning and arguments only add to the estimate.
        onText: (text) => {
          answerBegan = true;
          streamedBytes += utf8Bytes(text);
          sent.onText(text);
        },
        onReasoning: (text) => {
          streamedBytes += utf8Bytes(text);
          sent.onReasoning?.(text);
        },
        onToolArgs: (part) => {
          streamedBytes += utf8Bytes(part.text);
          sent.onToolArgs?.(part);
        },
      });
    } catch (thrown) {
      const streamed = thrown instanceof ProviderStreamError ? thrown : null;
      const error = streamed === null ? thrown : streamed.cause;
      // An error the provider sent in its stream with no HTTP status of its own is the provider's error too.
      const providerError =
        classifyRejection(error, providerAdapter(connection.kind)) ??
        (streamed === null
          ? null
          : {
              statusCode: null,
              reason: 'provider_error' as const,
              responseBody:
                error instanceof Error ? error.message : String(error),
            });
      const reported = streamed?.usage ?? null;
      const { aborted } = sent.signal;
      const usage =
        reported ??
        (isBilled({ answerBegan, aborted, providerError })
          ? estimatedUsage(sentBytes, streamedBytes)
          : null);
      if (usage !== null) {
        const { callId } = await sent.record(usage);
        sent.logger.warn(
          reported === null
            ? 'unfinished model request recorded with estimated usage'
            : 'failed model request recorded with reported usage',
          {
            model: sent.call.model,
            callId,
            ...usage,
            estimated: reported === null,
            aborted,
            durationMs: this.clock.now().getTime() - startedAt,
          },
        );
      }
      sent.signal.throwIfAborted();
      if (providerError === null) throw error;
      const reason = isAnswerLimitError(error)
        ? 'answer_limit'
        : providerError.reason;
      // The logger's mask hides any remembered key the provider might echo in its body (KD-7).
      sent.logger.warn('model call failed', {
        model: sent.call.model,
        provider: connection.name,
        reason,
        statusCode: providerError.statusCode,
        responseBody: providerError.responseBody,
        durationMs: this.clock.now().getTime() - startedAt,
      });
      return {
        kind: 'model_error',
        reason: chatReason(reason),
        provider: connection.name,
        statusCode: providerError.statusCode,
      };
    }
    const { generation: answered, estimated } = withEstimatedCounts(
      generation,
      sentBytes,
    );
    const { callId } = await sent.record(answered.usage);
    // Whatever was streamed before a refusal is no answer.
    if (answered.finishReason === 'content-filter') {
      sent.logger.warn('model declined to answer', {
        model: sent.call.model,
        provider: connection.name,
        callId,
        ...answered.usage,
        durationMs: this.clock.now().getTime() - startedAt,
      });
      return {
        kind: 'model_error',
        reason: 'model_refused',
        provider: connection.name,
        statusCode: null,
      };
    }
    for (const call of answered.toolCalls) {
      if (call.unparsedArgs === undefined) continue;
      // The tool step refuses such a call. Its text, or a parser error that quotes it, may hold what a tool keeps out of
      // the log.
      sent.logger.warn('model tool call arguments are not JSON', {
        model: sent.call.model,
        callId,
        toolCallId: call.toolCallId,
        tool: call.toolName,
        chars: call.unparsedArgs.length,
      });
    }
    if (answered.streamError !== undefined) {
      // The provider's error cut the answer, and the agent goes on from it, so this is its one record.
      sent.logger.warn('model answer cut by a provider error', {
        model: sent.call.model,
        provider: connection.name,
        callId,
        responseBody: answered.streamError,
        tools: answered.toolCalls.map((call) => call.toolName),
      });
    }
    if (estimated.length > 0) {
      sent.logger.warn('model answer recorded with partly estimated usage', {
        model: sent.call.model,
        provider: connection.name,
        callId,
        ...answered.usage,
        estimated,
      });
    }
    return {
      kind: 'generated',
      generation: answered,
      callId,
      durationMs: this.clock.now().getTime() - startedAt,
    };
  }

  /**
   * What the model has written so far in the task's running agent call (KD-2, chat-elements KD-4): its text parts
   * only, never a tool call, with the time of the call's first part of any kind; `null` when no such call runs, its
   * step's signal was aborted, or no text has arrived yet.
   */
  partialOf(taskId: string): PartialText | null {
    const held = this.heldCalls.get(taskId);
    if (
      held === undefined ||
      held.signal.aborted ||
      held.text === '' ||
      held.firstTokenAt === null
    )
      return null;
    return {
      generationId: held.generationId,
      text: held.text,
      firstTokenAt: held.firstTokenAt.toISOString(),
    };
  }

  /**
   * Runs one request of an agent call with its text and reasoning parts going to the feed and the time of its first
   * part of any kind taken by the client's clock (chat-elements KD-4). When the call streams its text
   * (`streamsText`), its answer's text and that time are held by task until the call ends in any way (KD-2); a
   * compaction call is not held. A call of a cut-off step that ends after the task's next call began releases only
   * its own state.
   */
  private async holdingCall<T>(
    request: ModelCallRequest,
    send: (receivers: PartReceivers) => Promise<T>,
  ): Promise<{
    readonly sent: T;
    readonly firstTokenAt: Date | null;
    readonly generationId: string;
  }> {
    const generationId = randomUUID();
    const feed = this.deltaReceivers(request, generationId);
    const held: HeldCall = {
      generationId,
      text: '',
      firstTokenAt: null,
      signal: request.signal,
    };
    const arrived = (): void => {
      held.firstTokenAt ??= this.clock.now();
    };
    const receivers: PartReceivers = {
      onText: (text) => {
        arrived();
        held.text += text;
        feed.onText(text);
      },
      onReasoning: (text) => {
        arrived();
        feed.onReasoning?.(text);
      },
      onToolArgs: (part) => {
        arrived();
        feed.onToolArgs?.(part);
      },
    };
    if (request.streamsText) this.heldCalls.set(request.taskId, held);
    try {
      return {
        sent: await send(receivers),
        firstTokenAt: held.firstTokenAt,
        generationId,
      };
    } finally {
      if (this.heldCalls.get(request.taskId) === held)
        this.heldCalls.delete(request.taskId);
    }
  }

  /**
   * The text, reasoning and tool-arguments parts of an agent's call to the hook: text and reasoning each with its own
   * offsets from 0, the arguments of each tool call with offsets from 0 of their own; a call
   * that does not stream its text gives the hook no part.
   */
  private deltaReceivers(
    request: ModelCallRequest,
    generationId: string,
  ): PartReceivers {
    const onTextDelta = this.onTextDelta;
    if (onTextDelta === undefined || !request.streamsText)
      return { onText: () => {}, onReasoning: () => {}, onToolArgs: () => {} };
    const { ownerId, rootId, taskId: agentId, logger } = request;
    const receiver = (kind: 'text' | 'reasoning') => {
      let offset = 0;
      return (text: string) => {
        deliver(
          onTextDelta,
          { ownerId, rootId, agentId, generationId, kind, offset, text },
          logger,
        );
        offset += text.length;
      };
    };
    const argsOffsets = new Map<string, number>();
    return {
      onText: receiver('text'),
      onReasoning: receiver('reasoning'),
      onToolArgs: ({ callId, tool, text }) => {
        const offset = argsOffsets.get(callId) ?? 0;
        argsOffsets.set(callId, offset + text.length);
        deliver(
          onTextDelta,
          {
            ownerId,
            rootId,
            agentId,
            generationId,
            kind: 'tool_args',
            callId,
            tool,
            offset,
            text,
          },
          logger,
        );
      },
    };
  }
}

/** Gives a part to the hook; a failure of the hook is a `warn` and nothing more. */
function deliver(
  onTextDelta: OnTextDelta,
  delta: TextDelta,
  logger: Logger,
): void {
  try {
    onTextDelta(delta);
  } catch (error) {
    logger.warn('text delta hook failed', {
      agentId: delta.agentId,
      error: error instanceof Error ? error.message : String(error),
    });
  }
}
