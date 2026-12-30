import { randomUUID } from 'node:crypto';
import { Agent } from '@mastra/core/agent';
import { MastraError } from '@mastra/core/error';
import { noopLogger } from '@mastra/core/logger';
import type { ChunkType } from '@mastra/core/stream';
import { createTool } from '@mastra/core/tools';

import type { FileSummary, ReasoningLevel } from '@overture-os/contracts';
import type { CallUsage } from '@overture-os/runtime';

import { jsonObjectOf } from '../json-object';
import type { AnswerPart, RequestTool } from '../session/history-entries';

import {
  providerAdapter,
  type LanguageModel,
  type ProviderOptions,
} from './providers/adapters';
import type { ProviderConnection } from './providers/provider-registry';

/** The JSON Schema of an object, as an MCP server lists the arguments of its tool. */
export interface JsonSchemaObject {
  readonly type: 'object';
  readonly [keyword: string]: unknown;
}

/** One tool call of a model answer, as the model wrote it; its arguments are not checked yet. */
export interface AgentToolCall {
  readonly toolCallId: string;
  readonly toolName: string;
  /** null when the model wrote arguments that are not JSON. */
  readonly args: unknown;
  /** The text the model wrote as arguments when it is not JSON (`args` is null then); absent otherwise. */
  readonly unparsedArgs?: string;
}

/** A JSON value: what a tool result carries back to the model. */
export type JsonValue =
  null | string | number | boolean | JsonValue[] | { [key: string]: JsonValue };

/** The result of one tool call, as the session hands it back to the model. */
export interface AgentToolResult {
  readonly toolCallId: string;
  readonly toolName: string;
  readonly output: JsonValue;
  /** The tools the call opened; `withToolReferences` takes it off a message before it is sent. */
  readonly opened?: OpenedTools;
  /** The names of the tools the result opens: it is sent as references to them alone, and its text stands after it. */
  readonly references?: readonly string[];
}

/** How a result that opened tools goes to a provider that understands references to them. */
export interface OpenedTools {
  /** The opened tools the request holds as loaded, so a reference finds its description. */
  readonly references: readonly string[];
  /** The result without the descriptions of the tools: what it is sent as when it has no reference. */
  readonly output: string;
  /** The user message with the result's text, sent after the references. */
  readonly text: string;
}

/** Provider metadata as the AI SDK hands it: per provider, its JSON values (Anthropic's thinking signature). */
export type ProviderMetadata = Readonly<
  Record<string, Readonly<Record<string, JsonValue>>>
>;

/**
 * One reasoning part of a model answer: its text, the provider metadata it must go back with, and the
 * catalog id of the model that wrote it — a signature is valid only for that model (KD-3).
 */
export interface ReasoningPart {
  readonly text: string;
  /** null when the provider gave none. */
  readonly providerMetadata: ProviderMetadata | null;
  readonly model: string;
}

/**
 * One part of a user message: a text, or a file whose bytes the provider reads itself — an image or a
 * PDF, told apart by the content type (KD-4). The name goes to the provider with the bytes.
 */
export type UserContentPart =
  | { readonly type: 'text'; readonly text: string }
  | {
      readonly type: 'file';
      readonly data: Uint8Array;
      readonly mediaType: string;
      readonly name: string;
    };

/**
 * A file a user message refers to (conversation-files KD-4): the message builder puts it in place of an attachment
 * without reading bytes, and `ModelClient` replaces it with the file's line and, when the rule allows, its bytes.
 */
export interface FileRefPart {
  readonly type: 'file_ref';
  readonly file: FileSummary;
}

/** A model answer or the results of its calls: these go to the provider as they are. */
type AnswerOrResults =
  | {
      readonly role: 'assistant';
      readonly content: string;
      readonly toolCalls: readonly AgentToolCall[];
      readonly reasoning?: readonly ReasoningPart[];
      /** The order the model wrote the parts in; absent for the usual one: reasoning, text, calls. */
      readonly parts?: readonly AnswerPart[];
      /** Its reasoning was written after another start of the request than the call sends. */
      readonly beforeStart?: true;
    }
  | { readonly role: 'tool'; readonly results: readonly AgentToolResult[] };

/**
 * One message of an agent session: a text (or a user message of text parts and file references), a model answer
 * with its tool calls, or the results of those calls. A model answer carries the reasoning parts that go back to
 * the provider with it; which answers carry them is the caller's choice (KD-3).
 */
export type AgentTurnMessage =
  | {
      readonly role: 'user';
      readonly content: string | readonly (UserContentPart | FileRefPart)[];
    }
  | AnswerOrResults;

/** A message as one request sends it: the file references of its user messages are resolved by `ModelClient`. */
export type SentTurnMessage =
  | {
      readonly role: 'user';
      readonly content: string | readonly UserContentPart[];
    }
  | AnswerOrResults;

/**
 * Why the package calls the model: a turn of an agent session, or a one-off `completeText` outside any
 * task (the conversation title) — the scripted double of the tests answers the two from separate scripts.
 */
export type TurnPurpose = 'agent_turn' | 'complete_text';

/** What one turn of an agent sends: one request with its tools, none of them executable. */
export interface AgentTurnCall {
  readonly purpose: TurnPurpose;
  readonly agentName: string;
  /** Catalog model id `<provider>/<model name>`; the name goes to the adapter of the connection's kind. */
  readonly model: string;
  /**
   * The model provider's connection read from its row for this call (KD-1, KD-2): the address and key the
   * request goes with. It carries the key, so it is never logged or recorded.
   */
  readonly connection: ProviderConnection;
  readonly instructions: string;
  /** The history of the session: the next request starts with the same messages, so the provider caches up to its end. */
  readonly messages: readonly SentTurnMessage[];
  /** A user message of this request only, sent after the history and outside the cache; absent — the call has none. */
  readonly temporaryMessage?: string;
  /**
   * The ids of the calls the conversation already holds, those the messages no longer show included: a new call never
   * keeps one of them. Absent — the calls of the answer are not kept.
   */
  readonly takenCallIds?: readonly string[];
  readonly tools: readonly RequestTool[];
  readonly maxOutputTokens: number;
  /**
   * How much the model reasons before it answers. `off` sends no reasoning setting, so the request is the
   * provider's default; the other levels go to the AI SDK's one `reasoning` setting, and the provider adapter
   * turns it into its own form (KD-3).
   */
  readonly reasoning: ReasoningLevel;
}

/** The finish reason of an answer whose stream the provider closed without giving one, as the AI SDK names it. */
export const STREAM_CLOSED = 'interrupted';

/** The error the AI SDK's OpenAI-compatible model reports in place of that finish reason. */
const STREAM_CLOSED_ERROR = 'Response stream ended without a finish reason.';

/**
 * A resolved turn: its finish reason, text, reasoning parts (none when the model did not reason), the tool
 * calls not yet run, and usage as the ledger takes it.
 */
export interface AgentTurnGeneration {
  readonly finishReason: string | undefined;
  readonly text: string;
  readonly reasoning: readonly ReasoningPart[];
  readonly toolCalls: readonly AgentToolCall[];
  /** The order the model wrote the parts in; absent for the usual one: reasoning, text, calls. */
  readonly parts?: readonly AnswerPart[];
  readonly usage: CallUsage;
  /** The provider's error that cut the answer; absent for a whole answer. */
  readonly streamError?: string;
}

/**
 * How a streamed turn is watched: its cancel, the receiver of each part of the answer's text and the receiver of
 * each part of the reasoning text, in stream order (KD-3, model-catalogue KD-6).
 */
export interface StreamTurnOptions {
  readonly signal: AbortSignal;
  readonly onText: (text: string) => void;
  /** None: the reasoning parts go nowhere while the turn runs; they still come back with the generation. */
  readonly onReasoning?: (text: string) => void;
  /** Each part of a tool call's arguments; none: nobody listens (the call still comes back with the generation). */
  readonly onToolArgs?: (part: ToolArgsPart) => void;
}

/** A part of the raw JSON text of a tool call's arguments, as the model writes it. */
export interface ToolArgsPart {
  readonly callId: string;
  readonly tool: string;
  readonly text: string;
}

/**
 * An error the provider sent inside its stream: the original error is `cause`, which the caller reads the reason from,
 * and `usage` is what the provider counted before it, or `null` when it reported none.
 */
export class ProviderStreamError extends Error {
  constructor(
    cause: unknown,
    readonly usage: CallUsage | null,
  ) {
    super('the provider ended its stream with an error', { cause });
    this.name = 'ProviderStreamError';
  }
}

/**
 * Whether the error stands for an answer that reached its output limit with neither text nor a call: Mastra reports
 * such an answer as an error of its own, with the finish reason in its details.
 */
export function isAnswerLimitError(error: unknown): boolean {
  return (
    error instanceof MastraError && error.details?.finishReason === 'length'
  );
}

/**
 * The model client of an agent turn: one streamed request that hands each text part to `onText` and
 * returns the tool calls instead of running them. A provider error rejects the returned promise.
 */
export interface AgentTurnModelClient {
  streamTurn(
    call: AgentTurnCall,
    options: StreamTurnOptions,
  ): Promise<AgentTurnGeneration>;
}

/**
 * Usage as the ledger takes it: Mastra's `inputTokens` is the whole input, the cached parts included.
 * A field the provider did not report counts as zero.
 */
function callUsage(usage: {
  inputTokens?: number;
  outputTokens?: number;
  cachedInputTokens?: number;
  cacheCreationInputTokens?: number;
}): CallUsage {
  return {
    inputTokens: usage.inputTokens ?? 0,
    outputTokens: usage.outputTokens ?? 0,
    cacheReadTokens: usage.cachedInputTokens ?? 0,
    cacheWriteTokens: usage.cacheCreationInputTokens ?? 0,
  };
}

/** A user message's content in the form `stream` sends it: a file part carries its bytes and name. */
function userContent(content: string | readonly UserContentPart[]) {
  if (typeof content === 'string') return content;
  return content.map((part) =>
    part.type === 'text'
      ? part
      : {
          type: 'file' as const,
          data: part.data,
          mediaType: part.mediaType,
          filename: part.name,
        },
  );
}

/** One part of a model answer in the form `stream` sends it. */
type AnswerContentPart =
  | { readonly type: 'text'; readonly text: string }
  | {
      readonly type: 'reasoning';
      readonly text: string;
      readonly providerOptions?: ProviderMetadata;
    }
  | {
      readonly type: 'tool-call';
      readonly toolCallId: string;
      readonly toolName: string;
      readonly input: unknown;
    };

/** The parts of a model answer in the form `stream` sends them, in the order the model wrote them. */
function answerContent({
  content,
  toolCalls,
  reasoning = [],
  parts,
}: Extract<SentTurnMessage, { role: 'assistant' }>): AnswerContentPart[] {
  const reasoningParts = reasoning.map(
    ({ text, providerMetadata }): AnswerContentPart => ({
      type: 'reasoning',
      text,
      ...(providerMetadata === null
        ? {}
        : { providerOptions: providerMetadata }),
    }),
  );
  const callParts = toolCalls.map(
    ({ toolCallId, toolName, args }): AnswerContentPart => ({
      type: 'tool-call',
      toolCallId,
      toolName,
      input: args,
    }),
  );
  // A provider refuses a text of spaces alone.
  const textParts = (text: string): AnswerContentPart[] =>
    text.trim() === '' ? [] : [{ type: 'text', text }];
  if (parts === undefined)
    return [...reasoningParts, ...textParts(content), ...callParts];
  let textFrom = 0;
  return parts.flatMap((part): AnswerContentPart[] => {
    switch (part.kind) {
      case 'reasoning':
        return reasoningParts.splice(0, 1);
      case 'text': {
        const from = textFrom;
        textFrom += part.length;
        return textParts(content.slice(from, textFrom));
      }
      case 'tool_call':
        return callParts.splice(0, 1);
    }
  });
}

/**
 * A result of references only. The library would turn a reference in the result itself into text, so the result is
 * given as the ready output for the model, which it passes on as it is.
 */
function referencesOutput(names: readonly string[]): ProviderOptions {
  return {
    mastra: {
      modelOutput: {
        type: 'content',
        value: names.map((toolName) => ({
          type: 'custom',
          providerOptions: { anthropic: { type: 'tool-reference', toolName } },
        })),
      },
    },
  };
}

/** One session message in the form `stream` sends it. */
function turnMessage(message: SentTurnMessage) {
  switch (message.role) {
    case 'user':
      return { role: 'user' as const, content: userContent(message.content) };
    case 'assistant':
      return { role: 'assistant' as const, content: answerContent(message) };
    case 'tool':
      return {
        role: 'tool' as const,
        content: message.results.map(
          ({ toolCallId, toolName, output, references }) => ({
            type: 'tool-result' as const,
            toolCallId,
            toolName,
            output: { type: 'json' as const, value: output },
            ...(references === undefined
              ? {}
              : { providerOptions: referencesOutput(references) }),
          }),
        ),
      };
  }
}

/**
 * The cache mark on a sent message. Mastra drops the message-level provider options of a `tool`
 * message, so there the mark goes on its last result part, where the provider reads it the same way
 * (KD-6). Mastra copies a result part's options onto the tool call it answers, so the answer just
 * before carries a mark too: three breakpoints with the system block, within the provider's four. A result of
 * references is never the last message: its text follows it.
 */
function withCacheMark(
  sent: ReturnType<typeof turnMessage>,
  cacheMark: ProviderOptions,
) {
  if (sent.role !== 'tool') return { ...sent, providerOptions: cacheMark };
  const last = sent.content.length - 1;
  return {
    ...sent,
    content: sent.content.map((part, index) =>
      index === last ? { ...part, providerOptions: cacheMark } : part,
    ),
  };
}

/**
 * The messages of a turn: the history, then the temporary message. The adapter's cache mark stands on the last
 * message of the history, so the next request finds the cached history whatever its temporary message says; without
 * a mark (the provider caches the request's start itself) none is marked.
 */
function turnMessages(
  {
    messages,
    temporaryMessage,
  }: Pick<AgentTurnCall, 'messages' | 'temporaryMessage'>,
  cacheMark: ProviderOptions | null,
) {
  const history = messages.map((message, index) => {
    const sent = turnMessage(message);
    return cacheMark !== null && index === messages.length - 1
      ? withCacheMark(sent, cacheMark)
      : sent;
  });
  return temporaryMessage === undefined
    ? history
    : [...history, turnMessage({ role: 'user', content: temporaryMessage })];
}

/** The model name of a catalog id: the part after the first slash (the provider is the part before). */
function modelName(modelId: string): string {
  return modelId.slice(modelId.indexOf('/') + 1);
}

/** What makes the provider hold a tool apart from the start of the request until a result refers to it. */
const DEFERRED = { providerOptions: { anthropic: { deferLoading: true } } };

/**
 * A deferred entry no result ever refers to, so the model never reads it. The provider writes the start of a request
 * differently once its list holds any deferred tool; with this entry always there, the first loaded tool leaves the
 * start, and the cache of the history after it, as they were.
 */
const DEFERRED_PLACEHOLDER = createTool({
  id: 'deferred_placeholder',
  description: 'Not a tool.',
  inputSchema: { type: 'object', properties: {} } as JsonSchemaObject,
  ...DEFERRED,
});

/**
 * The tools as Mastra tools without `execute`: the model may call them, Mastra cannot run them. Where the provider
 * understands references, a loaded tool is deferred: the model reads its description at the reference, and the start
 * of the request stays as it was. A request without tools gets no placeholder: the provider refuses a list of deferred
 * tools alone.
 */
function turnTools(
  tools: readonly RequestTool[],
  toolReferences: boolean,
): Record<string, ReturnType<typeof createTool>> {
  const sent = Object.fromEntries(
    tools.map(({ name, description, schema, loaded }) => [
      name,
      createTool({
        id: name,
        description,
        inputSchema: JSON.parse(schema) as JsonSchemaObject,
        ...(toolReferences && loaded ? DEFERRED : {}),
      }),
    ]),
  );
  return toolReferences && tools.length > 0
    ? { [DEFERRED_PLACEHOLDER.id]: DEFERRED_PLACEHOLDER, ...sent }
    : sent;
}

/** A new id of a call: nine letters and digits, the strictest form a provider takes an id back in. */
const newCallId = (): string => randomUUID().replaceAll('-', '').slice(0, 9);

type ModelStream = Awaited<ReturnType<LanguageModel['doStream']>>['stream'];
type ModelStreamPart =
  ModelStream extends ReadableStream<infer Part> ? Part : never;

/**
 * The provider's stream with an id of its own for every tool call: a call whose id is taken — by an earlier call of the
 * conversation or of this answer — gets a new one in all its parts. The provider's parts of two calls with one id come
 * start by start and end by end, so the open calls of an id are kept oldest first.
 */
function uniqueCallIds(
  takenIds: Iterable<string>,
): TransformStream<ModelStreamPart, ModelStreamPart> {
  const taken = new Set(takenIds);
  const open = new Map<string, string[]>();
  const claim = (providerId: string): string => {
    const id = taken.has(providerId) ? newCallId() : providerId;
    taken.add(id);
    return id;
  };
  const withOwnId = (part: ModelStreamPart): ModelStreamPart => {
    switch (part.type) {
      case 'tool-input-start': {
        const id = claim(part.id);
        open.set(part.id, [...(open.get(part.id) ?? []), id]);
        return { ...part, id };
      }
      case 'tool-input-delta':
        return { ...part, id: open.get(part.id)?.at(-1) ?? part.id };
      case 'tool-input-end':
        return { ...part, id: open.get(part.id)?.[0] ?? part.id };
      case 'tool-call':
        return {
          ...part,
          toolCallId:
            open.get(part.toolCallId)?.shift() ?? claim(part.toolCallId),
        };
      default:
        return part;
    }
  };
  return new TransformStream({
    transform: (part, controller) => controller.enqueue(withOwnId(part)),
  });
}

/**
 * The model whose streamed calls have ids no other call of the conversation has. It stands under Mastra, which keeps
 * one call per id and would lose the second of two.
 */
function withUniqueCallIds(
  model: LanguageModel,
  { messages, takenCallIds = [] }: AgentTurnCall,
): LanguageModel {
  // A fork's request also carries its parent's calls, which its own history does not hold.
  const sentIds = messages.flatMap((message) =>
    message.role === 'assistant'
      ? message.toolCalls.map(({ toolCallId }) => toolCallId)
      : [],
  );
  return {
    specificationVersion: model.specificationVersion,
    provider: model.provider,
    modelId: model.modelId,
    supportedUrls: model.supportedUrls,
    doGenerate: (options) => model.doGenerate(options),
    async doStream(options) {
      const result = await model.doStream(options);
      return {
        ...result,
        stream: result.stream.pipeThrough(
          uniqueCallIds([...takenCallIds, ...sentIds]),
        ),
      };
    },
  };
}

/** The order an answer usually has. */
const USUAL_ORDER: readonly AnswerPart['kind'][] = [
  'reasoning',
  'text',
  'tool_call',
];

function inUsualOrder(parts: readonly AnswerPart[]): boolean {
  const places = parts.map(({ kind }) => USUAL_ORDER.indexOf(kind));
  return places.every(
    (place, index) => index === 0 || place >= places[index - 1]!,
  );
}

/** A tool call as the stream carried it so far. */
interface StreamedCall {
  /** The name of its streaming start; `undefined` when it had none. */
  readonly toolName: string | undefined;
  /** The text of its arguments; `undefined` before their first part. */
  readonly argsText: string | undefined;
}

/** What the full stream carried: the answer's text, the order of its parts and each streamed tool call by its id. */
interface StreamedParts {
  readonly text: string;
  readonly parts: readonly AnswerPart[];
  readonly calls: ReadonlyMap<string, StreamedCall>;
}

/**
 * Hands every non-empty text part of the full stream to `onText`, every non-empty reasoning part to
 * `onReasoning` and every part of a tool call's arguments to `onToolArgs`, in order, until the stream ends, and
 * returns what it read; a whole answer's parts are read from the output's promises. The tool's name comes with the
 * call's streaming start, before its argument parts.
 */
async function readParts(
  fullStream: AsyncIterable<ChunkType>,
  {
    onText,
    onReasoning,
    onToolArgs,
  }: Pick<StreamTurnOptions, 'onText' | 'onReasoning' | 'onToolArgs'>,
): Promise<StreamedParts> {
  const calls = new Map<string, StreamedCall>();
  const parts: AnswerPart[] = [];
  // The output keeps one reasoning part and one call per id, so an id has one place too.
  const placed = new Set<string>();
  const place = (kind: 'reasoning' | 'tool_call', id: string): void => {
    const key = `${kind}:${id}`;
    if (placed.has(key)) return;
    placed.add(key);
    parts.push({ kind });
  };
  let text = '';
  for await (const part of fullStream) {
    if (part.type === 'reasoning-start') place('reasoning', part.payload.id);
    else if (part.type === 'tool-call')
      place('tool_call', part.payload.toolCallId);
    if (part.type === 'text-delta' && part.payload.text !== '') {
      const { length } = part.payload.text;
      const last = parts.at(-1);
      if (last?.kind === 'text')
        parts[parts.length - 1] = {
          kind: 'text',
          length: last.length + length,
        };
      else parts.push({ kind: 'text', length });
      text += part.payload.text;
      onText(part.payload.text);
    } else if (part.type === 'reasoning-delta' && part.payload.text !== '')
      onReasoning?.(part.payload.text);
    else if (part.type === 'tool-call-input-streaming-start')
      calls.set(part.payload.toolCallId, {
        toolName: part.payload.toolName,
        argsText: calls.get(part.payload.toolCallId)?.argsText,
      });
    else if (part.type === 'tool-call-delta') {
      const { toolCallId, argsTextDelta } = part.payload;
      const known = calls.get(toolCallId);
      const tool = part.payload.toolName ?? known?.toolName;
      if (tool !== undefined)
        onToolArgs?.({ callId: toolCallId, tool, text: argsTextDelta });
      calls.set(toolCallId, {
        toolName: known?.toolName,
        argsText: (known?.argsText ?? '') + argsTextDelta,
      });
    } else if (
      part.type === 'tool-call' &&
      calls.get(part.payload.toolCallId)?.argsText === undefined &&
      part.payload.args !== undefined
    )
      // A provider that does not stream the arguments gives the whole call at once: its arguments are one part.
      onToolArgs?.({
        callId: part.payload.toolCallId,
        tool: part.payload.toolName,
        text: JSON.stringify(part.payload.args),
      });
  }
  return { text, parts, calls };
}

/** A call with its arguments; without them (`undefined`) it keeps the text the model wrote, and the tool step refuses it. */
function toolCallOf(
  call: Pick<AgentToolCall, 'toolCallId' | 'toolName'>,
  args: unknown,
  argsText: string,
): AgentToolCall {
  const { toolCallId, toolName } = call;
  return args === undefined
    ? { toolCallId, toolName, args: null, unparsedArgs: argsText }
    : { toolCallId, toolName, args };
}

/**
 * The tool calls of an answer the provider cut, as its stream carried them: each streamed call with a known tool, its
 * arguments parsed when they are a whole JSON object, else `null` with the text, so the tool step refuses it and the model reads why.
 */
function cutToolCalls({ calls }: StreamedParts): AgentToolCall[] {
  return [...calls].flatMap(([toolCallId, { toolName, argsText }]) =>
    toolName === undefined || argsText === undefined
      ? []
      : [
          toolCallOf(
            { toolCallId, toolName },
            jsonObjectOf(argsText) ?? undefined,
            argsText,
          ),
        ],
  );
}

/** The usage of an answer the provider reported none for; `ModelClient` records it by its estimate. */
const NO_USAGE: CallUsage = {
  inputTokens: 0,
  outputTokens: 0,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
};

/** Whether the provider reported any token: a request rejected before the stream reports none. */
function hasTokens(usage: CallUsage): boolean {
  return (
    usage.inputTokens +
      usage.outputTokens +
      usage.cacheReadTokens +
      usage.cacheWriteTokens >
    0
  );
}

/**
 * The production turn client: a new request agent per turn — a plain Mastra `Agent` without a `Mastra`
 * instance, memory or storage — and `Agent.stream` with `maxSteps: 1`, so one stream is one request and
 * its tool calls come back as data (ADR-0001, KD-3, KD-6). `errorProcessorDefaults: false` drops
 * Mastra's default error processors, which retry a provider error on their own, so a provider error ends
 * the call after one request (improvements KD-5). `noopLogger` silences Mastra's console line on a provider error, which carries the request
 * body with the prompt. Each text part of `fullStream` goes to `onText` and each reasoning part to `onReasoning`;
 * the text, tool calls and usage come from the output's promises. A provider error ends `fullStream` without an
 * exception: Mastra keeps it as the output's `error` (what `generate` throws after reading the whole stream), so it
 * is thrown here inside `ProviderStreamError`, with the usage the provider reported before it, and `ModelClient`
 * reads its reason. A cancel ends the stream the same quiet way, with the finish reason
 * `aborted` and no usage, so it is thrown too. The model, the cache mark and the reasoning options come from the adapter of the
 * connection's kind, built per call from the connection's address and key (KD-1, KD-3); the client reads
 * no settings. When the adapter gives a mark, the system block carries it, so the tools and instructions
 * before it are cached.
 */
export function createMastraTurnClient(): AgentTurnModelClient {
  return {
    async streamTurn(call, { signal, onText, onReasoning, onToolArgs }) {
      const adapter = providerAdapter(call.connection.kind);
      const agent = new Agent({
        id: `agent-${call.agentName}`,
        name: `Agent ${call.agentName}`,
        instructions: {
          role: 'system',
          content: call.instructions,
          ...(adapter.cacheMark === null
            ? {}
            : { providerOptions: adapter.cacheMark }),
        },
        model: withUniqueCallIds(
          adapter.languageModel(call.connection, modelName(call.model)),
          call,
        ),
        tools: turnTools(call.tools, adapter.toolReferences),
        errorProcessorDefaults: false,
      });
      agent.__setLogger(noopLogger);
      const output = await agent.stream(turnMessages(call, adapter.cacheMark), {
        maxSteps: 1,
        modelSettings: {
          maxOutputTokens: call.maxOutputTokens,
          ...(call.reasoning === 'off' ? {} : { reasoning: call.reasoning }),
        },
        // The kind's options of a call with a level (model-catalogue KD-2); a call without one sends none.
        ...(call.reasoning === 'off' || adapter.reasoningOptions === null
          ? {}
          : { providerOptions: adapter.reasoningOptions }),
        abortSignal: signal,
      });
      const streamed = await readParts(output.fullStream, {
        onText,
        onReasoning,
        onToolArgs,
      });
      if (output.error !== undefined) {
        // Mastra still gives the usage the provider reported before the failure (build check A, model-catalogue KD-5).
        // A usage that fails too is just absent: the provider's error is what the turn reports.
        const usage = await Promise.resolve(output.usage).then(
          callUsage,
          () => null,
        );
        const reported = usage !== null && hasTokens(usage) ? usage : null;
        // An error while the model wrote a tool call is its answer: the call comes back cut, the model reads the refusal and goes on.
        // So is the text of a stream closed without a finish reason: the model goes on from it.
        const toolCalls = cutToolCalls(streamed);
        const streamError =
          output.error instanceof Error
            ? output.error.message
            : String(output.error);
        const closed = streamError === STREAM_CLOSED_ERROR;
        if (
          (toolCalls.length > 0 || (closed && streamed.text !== '')) &&
          !signal.aborted
        )
          return {
            finishReason: closed ? STREAM_CLOSED : 'error',
            text: streamed.text,
            reasoning: [],
            toolCalls,
            usage: reported ?? NO_USAGE,
            streamError,
          };
        throw new ProviderStreamError(output.error, reported);
      }
      const [text, reasoning, toolCalls, usage, finishReason] =
        await Promise.all([
          output.text,
          output.reasoning,
          output.toolCalls,
          output.usage,
          output.finishReason,
        ]);
      // Mastra ends a cancelled stream as an answer without usage; it is not one, so the cancel is thrown.
      if (finishReason === 'aborted') signal.throwIfAborted();
      // Mastra drops a call the stream was closed inside of; the tool step refuses it, so the model learns it did not run.
      const lostCalls = cutToolCalls(streamed).filter(
        ({ toolCallId }) =>
          !toolCalls.some(({ payload }) => payload.toolCallId === toolCallId),
      );
      const parts: AnswerPart[] = [
        ...streamed.parts,
        ...lostCalls.map(() => ({ kind: 'tool_call' as const })),
      ];
      return {
        finishReason,
        text,
        reasoning: reasoning.map(({ payload }) => ({
          text: payload.text,
          providerMetadata: payload.providerMetadata ?? null,
          model: call.model,
        })),
        toolCalls: [
          ...toolCalls.map(({ payload }) =>
            // Mastra leaves `args` out when it cannot parse the model's JSON; null keeps the call, the tool step refuses it.
            toolCallOf(
              payload,
              payload.args,
              streamed.calls.get(payload.toolCallId)?.argsText ?? '',
            ),
          ),
          ...lostCalls,
        ],
        ...(inUsualOrder(parts) ? {} : { parts }),
        usage: callUsage(usage),
      };
    },
  };
}
