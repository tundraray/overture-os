import { MEGABYTE, type ModelProviderKind } from '@overture-os/contracts';
import type { FileThresholds } from '../file-parts';
import type { JsonValue } from '../mastra-turn';
import type { ProviderConnection } from './provider-registry';
import {
  field,
  type ModelsPage,
  readAnthropicPage,
  readGeminiPage,
  readOpenAICompatiblePage,
} from './model-list';
import { createAnthropic } from '@ai-sdk/anthropic';
import { createGoogleGenerativeAI } from '@ai-sdk/google';
import {
  createOpenAICompatible,
  type OpenAICompatibleProvider,
} from '@ai-sdk/openai-compatible';

/** Whether the texts are kept (`document`) or are the question searched with (`query`). */
export type EmbeddingInputType = 'document' | 'query';

/** Provider options of a request or a message, keyed by the provider's name in the AI SDK. */
export type ProviderOptions = Readonly<
  Record<string, Readonly<Record<string, JsonValue>>>
>;

/** An AI SDK embedding model; the three provider packages share one `@ai-sdk/provider`. */
export type EmbeddingModel = ReturnType<
  OpenAICompatibleProvider['embeddingModel']
>;

/** An AI SDK language model; the three provider packages share one `@ai-sdk/provider`. */
export type LanguageModel = ReturnType<
  OpenAICompatibleProvider['languageModel']
>;

/** The one request of the connection check: a `GET` of the provider's model list, no model is called (FR-15). */
export interface CheckRequest {
  readonly url: string;
  readonly headers: Readonly<Record<string, string>>;
}

export interface ProviderEmbeddings {
  model(connection: ProviderConnection, modelName: string): EmbeddingModel;
  /**
   * What the kind tells the provider about the texts and the catalogue's `dimensions` of the vectors;
   * `undefined` when it tells nothing.
   */
  providerOptions(
    inputType: EmbeddingInputType,
    dimensions: number,
  ): ProviderOptions | undefined;
}

/**
 * Everything that depends on the provider's kind (KD-3): the AI SDK model on the connection's address and
 * key, the cache mark, whether reasoning is bound to the request's start, the tool references, the embeddings, the «tools not accepted» and context overflow markers of an error body, the check
 * request and the reading of the model list. Building a model touches no network; the key is read from the connection on every call (KD-1).
 */
export interface ProviderAdapter {
  languageModel(
    connection: ProviderConnection,
    modelName: string,
  ): LanguageModel;
  /** The «cache up to here» mark of a message, or `null` when the provider caches the request's start itself. */
  readonly cacheMark: ProviderOptions | null;
  /**
   * Whether a signed reasoning part is valid only while everything the request holds before it stays the same: such a
   * provider may refuse a request with a part written after another start.
   */
  readonly reasoningBoundToStart: boolean;
  /**
   * Whether a result may open a tool by a reference to its description, which the request holds apart from its start.
   * Without it an opened tool stands at the end of the list, and its result reads the description to the model.
   */
  readonly toolReferences: boolean;
  /**
   * The provider options of a call with a reasoning level, or `null` when the kind needs none: the AI SDK turns the
   * level into the provider's fields itself (model-catalogue KD-2).
   */
  readonly reasoningOptions: ProviderOptions | null;
  /** `null` when the kind serves no embedding models. */
  readonly embeddings: ProviderEmbeddings | null;
  /** Whether a rejection is about the request's tools (design-core.md). */
  toolsRejected(statusCode: number, body: string): boolean;
  /**
   * Whether a rejection says the request does not fit the model's context window (runtime-fixes
   * design-steps.md KD-4): structured fields first, the provider's fixed error text where it has none.
   */
  contextOverflow(statusCode: number, body: string): boolean;
  checkRequest(connection: ProviderConnection): CheckRequest;
  /** The request of one page of the model list: the check request with the page parameters (model-catalogue KD-2). */
  modelsPageRequest(
    connection: ProviderConnection,
    cursor: string | null,
  ): CheckRequest;
  /** One page of the model list, or `null` when the body is not a model list of the kind. */
  readModelsPage(body: unknown, provider: string): ModelsPage | null;
  /** What the kind takes of images and PDFs in one call (conversation-files DD §Risks); the PDF mark is the model's. */
  readonly files: FileThresholds;
}

/** The image formats of a conversation file (conversation-files DD §Terms «Вид файла»). */
const IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/gif', 'image/webp'];

/**
 * The adapter of a kind. A function, not a constant map: the adapter files import `rejectionText` and `keyHeader` from here,
 * so the map is read only when called, after every module of the cycle has run.
 */
export function providerAdapter(kind: ModelProviderKind): ProviderAdapter {
  switch (kind) {
    case 'anthropic':
      return anthropicAdapter;
    case 'gemini':
      return geminiAdapter;
    case 'openai_compatible':
      return openAICompatibleAdapter;
  }
}

/** The header that carries the key, or no header when the provider has no key. */
function keyHeader(name: string, value: string | null): Record<string, string> {
  return value === null ? {} : { [name]: value };
}

/** A rejection of a malformed request: only these statuses can carry the «tools not accepted» marker. */
const TOOLS_REJECTION_STATUSES: ReadonlySet<number> = new Set([400, 422]);

/** The only status a context overflow is read from (runtime-fixes design-steps.md). */
const CONTEXT_OVERFLOW_STATUS = 400;

/**
 * The text fields of a provider's error body; empty strings when the body says none of them.
 * `errorType` is `metadata.error_type`, where OpenRouter names the error.
 */
export interface ProviderErrorText {
  readonly message: string;
  readonly param: string;
  readonly type: string;
  readonly code: string;
  readonly errorType: string;
}

function textField(value: unknown, name: string): string {
  const text = field(value, name);
  return typeof text === 'string' ? text : '';
}

/**
 * The fields of the error — under `error` as Anthropic, Gemini and OpenAI send it, or at the top of the body
 * as vLLM and Mistral do. A body that is not JSON gives empty strings.
 */
function errorText(body: string): ProviderErrorText {
  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    parsed = null;
  }
  const error =
    typeof parsed === 'object' && parsed !== null && 'error' in parsed
      ? parsed.error
      : parsed;
  return {
    message: textField(error, 'message'),
    param: textField(error, 'param'),
    type: textField(error, 'type'),
    code: textField(error, 'code'),
    errorType: textField(field(error, 'metadata'), 'error_type'),
  };
}

/** Reads a rejection for the «tools not accepted» marker: `null` unless the status is 400 or 422. */
function rejectionText(
  statusCode: number,
  body: string,
): ProviderErrorText | null {
  return TOOLS_REJECTION_STATUSES.has(statusCode) ? errorText(body) : null;
}

/** Reads a rejection for the context overflow marker: `null` unless the status is 400. */
function overflowText(
  statusCode: number,
  body: string,
): ProviderErrorText | null {
  return statusCode === CONTEXT_OVERFLOW_STATUS ? errorText(body) : null;
}

/** The check request with the query parameters of a page; a `null` parameter is not sent. */
function pageRequest(
  check: CheckRequest,
  parameters: Readonly<Record<string, string | null>>,
): CheckRequest {
  const url = new URL(check.url);
  for (const [name, value] of Object.entries(parameters)) {
    if (value !== null) url.searchParams.set(name, value);
  }
  return { url: url.toString(), headers: check.headers };
}

/** The largest page Anthropic and Gemini give. */
const MODELS_PAGE_SIZE = '1000';

/** The Messages API version the check request asks for. */
const ANTHROPIC_VERSION = '2023-06-01';

/**
 * Anthropic Messages through `@ai-sdk/anthropic` on the provider's versioned address (`…/v1`). Only this kind
 * marks where to cache to: an `ephemeral` breakpoint (KD-6). It serves no embeddings.
 */
const anthropicAdapter: ProviderAdapter = {
  languageModel(connection, modelName) {
    return createAnthropic({
      baseURL: connection.baseUrl,
      apiKey: connection.apiKey ?? undefined,
    })(modelName);
  },
  cacheMark: { anthropic: { cacheControl: { type: 'ephemeral' } } },
  reasoningBoundToStart: true,
  toolReferences: true,
  // Adaptive reasoning sends its text by itself.
  reasoningOptions: null,
  embeddings: null,
  toolsRejected(statusCode, body) {
    return (
      rejectionText(statusCode, body)?.message.startsWith('tools.') ?? false
    );
  },
  contextOverflow(statusCode, body) {
    const error = overflowText(statusCode, body);
    return (
      error !== null &&
      error.type === 'invalid_request_error' &&
      error.message.startsWith('prompt is too long')
    );
  },
  checkRequest(connection) {
    return {
      url: `${connection.baseUrl}/models`,
      headers: {
        'anthropic-version': ANTHROPIC_VERSION,
        ...keyHeader('x-api-key', connection.apiKey),
      },
    };
  },
  modelsPageRequest(connection, cursor) {
    return pageRequest(anthropicAdapter.checkRequest(connection), {
      limit: MODELS_PAGE_SIZE,
      after_id: cursor,
    });
  },
  readModelsPage: readAnthropicPage,
  files: {
    imageTypes: IMAGE_TYPES,
    maxImageBytes: 5 * MEGABYTE,
    maxCallBytes: 32 * MEGABYTE,
  },
};

/** The Gemini task type of each kind of embedded text. */
const TASK_TYPES: Readonly<Record<EmbeddingInputType, string>> = {
  document: 'RETRIEVAL_DOCUMENT',
  query: 'RETRIEVAL_QUERY',
};

function geminiProvider(connection: ProviderConnection) {
  return createGoogleGenerativeAI({
    baseURL: connection.baseUrl,
    apiKey: connection.apiKey ?? undefined,
  });
}

/**
 * Gemini through `@ai-sdk/google`. Its model's provider is `google.generative-ai`, so Mastra cleans each tool
 * schema with its Google compatibility layer before the request — the raw JSON Schema of an MCP tool too
 * (task-06 Investigation Notes); the adapter adds nothing to it. Gemini caches the request's start itself.
 */
const geminiAdapter: ProviderAdapter = {
  languageModel(connection, modelName) {
    return geminiProvider(connection)(modelName);
  },
  cacheMark: null,
  reasoningBoundToStart: false,
  toolReferences: false,
  // Gemini sends the text of its reasoning only when asked; the AI SDK sets the level but does not ask (AC-11.1).
  reasoningOptions: { google: { thinkingConfig: { includeThoughts: true } } },
  embeddings: {
    model(connection, modelName) {
      return geminiProvider(connection).embeddingModel(modelName);
    },
    // `gemini-embedding-001` answers 3072 dimensions unless asked for the catalogue's size.
    providerOptions(inputType, dimensions) {
      return {
        google: {
          taskType: TASK_TYPES[inputType],
          outputDimensionality: dimensions,
        },
      };
    },
  },
  toolsRejected(statusCode, body) {
    return (
      rejectionText(statusCode, body)?.message.includes(
        'function_declarations',
      ) ?? false
    );
  },
  // Neither Google's documentation nor its code shows the body of an overflow: none is recognised.
  contextOverflow() {
    return false;
  },
  checkRequest(connection) {
    return {
      url: `${connection.baseUrl}/models`,
      headers: keyHeader('x-goog-api-key', connection.apiKey),
    };
  },
  modelsPageRequest(connection, cursor) {
    return pageRequest(geminiAdapter.checkRequest(connection), {
      pageSize: MODELS_PAGE_SIZE,
      pageToken: cursor,
    });
  },
  readModelsPage: readGeminiPage,
  // GIF is not among Gemini's documented formats and was not checked on a request.
  files: {
    imageTypes: IMAGE_TYPES.filter((type) => type !== 'image/gif'),
    maxImageBytes: 20 * MEGABYTE,
    maxCallBytes: 20 * MEGABYTE,
  },
};

/** The server is named by the provider's name; it streams the usage only when asked (`includeUsage`). */
function openAICompatibleProvider(connection: ProviderConnection) {
  return createOpenAICompatible({
    name: connection.name,
    baseURL: connection.baseUrl,
    apiKey: connection.apiKey ?? undefined,
    includeUsage: true,
  });
}

/**
 * The OpenAI Chat Completions API through `@ai-sdk/openai-compatible`: OpenAI itself or a local server such
 * as vLLM, with or without a key. The server caches the request's start itself; embeddings take no options.
 */
const openAICompatibleAdapter: ProviderAdapter = {
  languageModel(connection, modelName) {
    return openAICompatibleProvider(connection).chatModel(modelName);
  },
  cacheMark: null,
  reasoningBoundToStart: false,
  toolReferences: false,
  // The server sends the reasoning text by itself.
  reasoningOptions: null,
  embeddings: {
    model(connection, modelName) {
      return openAICompatibleProvider(connection).embeddingModel(modelName);
    },
    providerOptions() {
      return undefined;
    },
  },
  toolsRejected(statusCode, body) {
    const error = rejectionText(statusCode, body);
    return (
      error !== null &&
      (error.message.includes('tools') || error.param.startsWith('tools'))
    );
  },
  // One adapter serves every OpenAI-compatible server, so each server's marker is checked: OpenAI and Groq
  // (`code`), OpenRouter (`metadata.error_type`), Mistral and llama.cpp (`type`), vLLM (fixed text, which
  // also catches OpenAI's code-less «This model's maximum context length»).
  contextOverflow(statusCode, body) {
    const error = overflowText(statusCode, body);
    return (
      error !== null &&
      (error.code === 'context_length_exceeded' ||
        error.errorType === 'context_length_exceeded' ||
        error.type === 'invalid_request_prompt_too_long' ||
        error.type === 'exceed_context_size_error' ||
        error.message.includes('maximum context length'))
    );
  },
  checkRequest(connection) {
    return {
      url: `${connection.baseUrl}/models`,
      headers: keyHeader(
        'authorization',
        connection.apiKey === null ? null : `Bearer ${connection.apiKey}`,
      ),
    };
  },
  // The whole list in one request.
  modelsPageRequest(connection) {
    return openAICompatibleAdapter.checkRequest(connection);
  },
  readModelsPage: readOpenAICompatiblePage,
  files: {
    imageTypes: IMAGE_TYPES,
    maxImageBytes: 20 * MEGABYTE,
    maxCallBytes: 20 * MEGABYTE,
  },
};
