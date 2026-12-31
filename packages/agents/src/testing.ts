import { randomUUID } from 'node:crypto';
import { z } from 'zod';

import {
  AgentContentSchema,
  DeepAgentContentSchema,
  McpErrorCode,
  modelProvider,
  ModelProviderKindSchema,
  RecordKindSchema,
  type AgentVersion,
  type ChatCatalogModel,
  type McpServerMode,
  type ModelPrice,
  type ModelProviderState,
  type ProviderReadiness,
  type ReasoningLevel,
  type RefusalDetail,
  type StartableBody,
  type ToolCallState,
  type ToolOutcome,
  type ToolRefusalReason,
} from '@overture-os/contracts';
import {
  agents,
  AgentsRepository,
  agentVersions,
  Db,
  MessagesRepository,
} from '@overture-os/db';
import type { Database } from '@overture-os/db/testing';
import {
  FIXTURE_SHARED_TOKEN,
  type FixtureProcess,
  type FixtureSource,
} from '@overture-os/mcp-fixture';
import type { CallUsage } from '@overture-os/runtime';

import { McpError, type McpRegistry } from './mcp';
import type { McpServerWrite } from './mcp/mcp-registry';
import { type ListedMcpTool } from './mcp/mcp-tool';
import type { AgentsProviders, AgentToolCall, AgentTurnMessage } from './model';
import type { EmbeddingClient } from './model/embeddings/embedding-client';
import type {
  AgentTurnCall,
  AgentTurnGeneration,
  AgentTurnModelClient,
  StreamTurnOptions,
} from './model/mastra-turn';
import { ModelClient } from './model/model-client';
import type { EmbeddingInputType } from './model/providers/adapters';
import { foldCalls, History } from './session';
import { type HistoryEntry } from './session/history-entries';
import type { AccessGate, EmbeddingVerdict, ModelVerdict } from './shared';
import {
  cliExecutorOf,
  type RecordHeader,
  type RecordLibrary,
  type ResolvedAgent,
} from './start';
import { LOAD_TOOLS_TOOL } from './tools';
import type { VectorStore } from './tools/memory/vector-store';

export { AgentsEmbeddings, type AgentTurnMessage } from './model';
export { AGENT_TURN_CLIENT, EMBEDDING_CLIENT } from './shared';
export { skillScriptToolName } from './tools/script-tool-name';

/**
 * The scripted model of the integration tests (a test double of the package's contract,
 * `@overture-os/agents/testing`): an `AgentTurnModelClient` behind `AGENT_TURN_CLIENT`, so it stands
 * INSIDE `ModelClient`, below its ledger write — the token ledger, the text parts with
 * their offsets and the provider messages are the package's own. A script is a list of replies of one
 * agent; every call is recorded with the messages exactly as the provider would get them, which is the
 * assertion surface for "the next model call sees X". An answer may carry its text in parts, which
 * stream to `onText` in order; it may wait on a latch, so a step is held with its call in flight; a
 * reply may be computed from the call's input; a reply may be a provider error. A call of
 * `agents.completeText` ({@link isTextCompletion}) is answered by the separate text script.
 */

/** Usage of an answer that names none: below any compaction threshold of the tests. */
export const DEFAULT_USAGE: CallUsage = {
  inputTokens: 1000,
  outputTokens: 100,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
};

/** The status of a scripted provider error unless named: an overloaded provider, `provider_unavailable`. */
const DEFAULT_ERROR_STATUS = 503;

/**
 * A point model calls hold at until the test opens it. `reached(n)` resolves once `n` calls arrived;
 * a held call gives up with its signal's reason when the step is cancelled, so a closing harness never
 * waits on a latch the test left shut.
 */
export interface Latch {
  /** Calls that have arrived at the latch. */
  readonly count: number;
  /** Resolves once `count` calls (1 by default) have arrived. */
  reached(count?: number): Promise<void>;
  /** Lets every held call, and every later one, through. */
  open(): void;
  /** Called by the double: counts the arrival and waits until the latch is open or `signal` aborts. */
  pass(signal: AbortSignal): Promise<void>;
}

export function createLatch(): Latch {
  let arrived = 0;
  let isOpen = false;
  const openWaiters: (() => void)[] = [];
  const countWaiters: { count: number; resolve: () => void }[] = [];

  return {
    get count() {
      return arrived;
    },
    reached(count = 1) {
      if (arrived >= count) return Promise.resolve();

      return new Promise<void>((resolve) =>
        countWaiters.push({ count, resolve }),
      );
    },
    open() {
      isOpen = true;
      for (const resolve of openWaiters.splice(0)) resolve();
    },
    pass(signal) {
      arrived += 1;

      for (const waiter of countWaiters.slice()) {
        if (arrived >= waiter.count) {
          countWaiters.splice(countWaiters.indexOf(waiter), 1);
          waiter.resolve();
        }
      }

      if (isOpen) return Promise.resolve();

      return new Promise<void>((resolve, reject) => {
        if (signal.aborted) {
          reject(signal.reason);
          return;
        }

        const onAbort = () => reject(signal.reason);
        signal.addEventListener('abort', onAbort, { once: true });

        openWaiters.push(() => {
          signal.removeEventListener('abort', onAbort);
          resolve();
        });
      });
    },
  };
}

/** One tool call of a scripted answer, by the name the model sees (`start_agent`, `mcp__logs__get_trace`). */
export interface ScriptedToolCall {
  readonly tool: string;
  readonly args: Readonly<Record<string, unknown>>;
}

/**
 * One answer of a script: text and/or tool calls, its usage, and an optional latch it waits on first.
 * `text` as a list is the text in parts: each part streams to `onText` in order, the answer's text is
 * their concatenation.
 */
export interface ScriptedAnswer {
  readonly text?: string | readonly string[];
  readonly calls?: readonly ScriptedToolCall[];
  /** Over {@link DEFAULT_USAGE}. */
  readonly usage?: Partial<CallUsage>;
  readonly latch?: Latch;
  /** Waited on after the text parts streamed, so a step is held with its text already in the feed. */
  readonly latchAfterText?: Latch;
  /** The answer ends at the output length limit: the double reports `finishReason: 'length'`. */
  readonly cutOff?: true;
}

/**
 * A provider error instead of an answer: the double rejects the call as the provider client does
 * (`AI_APICallError` with `statusCode`), and the session's model call ends in `model_error` after that one
 * request.
 */
export interface ScriptedModelError {
  readonly kind: 'model_error';
  readonly statusCode: number;
  /** Each failing call waits on it first, so a test decides when the agent fails. */
  readonly latch?: Latch;
  /** The provider's response body, as the adapter rules read it (a context overflow). */
  readonly body?: string;
}

export function modelError(
  statusCode = DEFAULT_ERROR_STATUS,
  latch?: Latch,
  body?: string,
): ScriptedModelError {
  return {
    kind: 'model_error',
    statusCode,
    ...(latch && { latch }),
    ...(body !== undefined && { body }),
  };
}

/** A reply computed from the call's input: the messages exactly as the provider would get them, and the call itself. */
export type ReplyFromInput = (
  messages: readonly AgentTurnMessage[],
  call: RecordedModelCall,
) => ScriptedAnswer | ScriptedModelError;

/** What a script answers one call with. */
export type ScriptedReply =
  ScriptedAnswer | ScriptedModelError | ReplyFromInput;

/** A model call as the double received it. */
export interface RecordedModelCall {
  readonly agentName: string;
  readonly model: string;
  /** The reasoning level the request goes with. */
  readonly reasoning: ReasoningLevel;
  /** The system text exactly as the provider would get it: the start of the conversation's requests. */
  readonly instructions: string;
  /** The history of the session exactly as the provider would get it, the platform messages included. */
  readonly messages: readonly AgentTurnMessage[];
  /** The message sent after the history for this call only, the request of a compaction; `null` — the call has none. */
  readonly temporaryMessage: string | null;
  /** Names of the tools offered to the model. */
  readonly toolNames: readonly string[];
  /** The description of each offered tool, by name, exactly as the provider would get it. */
  readonly toolDescriptions: Readonly<Record<string, string>>;
  /** The argument schema of each offered tool, by name, parsed. */
  readonly toolSchemas: Readonly<Record<string, unknown>>;
  /** Ids the double gave the tool calls of its answer, in order; empty until it answered. */
  readonly toolCallIds: string[];
}

/**
 * Which calls a script answers: `task` — the latest user message of the call equals this text (the
 * agent's task; the latest one wins, so a fork is told apart from the parent whose history it carries);
 * `agent` — the definition name, for an agent whose task the model no longer sees (after compaction)
 * or whose task the test does not know in advance.
 */
export type ScriptKey = { readonly task: string } | { readonly agent: string };

export interface ScriptOptions {
  /** Answers every call past the listed replies; without it such a call fails the step. */
  readonly thereafter?: ScriptedReply;
}

/** The calls one script answered, in order. */
export interface Script {
  readonly calls: readonly RecordedModelCall[];
  /** Resolves once `count` calls of this script have started. */
  called(count: number): Promise<void>;
}

/** A `completeText` call as the double received it. */
export interface RecordedTextCall {
  readonly model: string;
  /** The system block (`completeText`'s `system`). */
  readonly system: string;
  /** The one user message (`completeText`'s `prompt`). */
  readonly prompt: string;
}

/** The `completeText` calls the text script answered, in order. */
export interface TextScript {
  readonly calls: readonly RecordedTextCall[];
  /** Resolves once `count` calls have started. */
  called(count: number): Promise<void>;
}

export interface ScriptedModel {
  /** The double, behind `AGENT_TURN_CLIENT`. */
  readonly turnClient: AgentTurnModelClient;
  /** Every agent call of every script, in order of arrival; `completeText` calls are not among them. */
  readonly calls: readonly RecordedModelCall[];
  /** Adds the replies of one agent. */
  script(
    key: ScriptKey,
    replies: readonly ScriptedReply[],
    options?: ScriptOptions,
  ): Script;
  /**
   * Sets the reply to every `completeText` call: an answer (its latch holds the call), or a provider
   * error. Without it a `completeText` call fails as a defect of the test.
   */
  completeText(reply: ScriptedAnswer | ScriptedModelError): TextScript;
}

interface ScriptState {
  readonly key: ScriptKey;
  readonly replies: readonly ScriptedReply[];
  readonly thereafter: ScriptedReply | undefined;
  readonly calls: RecordedModelCall[];
  readonly waiters: { count: number; resolve: () => void }[];
}

function describeKey(key: ScriptKey): string {
  return 'task' in key ? `task "${key.task}"` : `agent "${key.agent}"`;
}

function isModelError(
  reply: ScriptedAnswer | ScriptedModelError,
): reply is ScriptedModelError {
  return 'kind' in reply && reply.kind === 'model_error';
}

/** The rejection the provider client gives: `classifyRejection` reads it by `name`, `statusCode` and `responseBody`. */
function providerError(
  caller: string,
  statusCode: number,
  responseBody?: string,
): Error {
  const error = new Error(
    `Scripted provider error ${statusCode} for ${caller}`,
  );

  error.name = 'AI_APICallError';
  return Object.assign(
    error,
    { statusCode },
    responseBody === undefined ? {} : { responseBody },
  );
}

/** Resolves the waiters whose count the calls reached. */
function resolveWaiters(
  waiters: { count: number; resolve: () => void }[],
  arrived: number,
): void {
  for (const waiter of waiters.slice()) {
    if (arrived >= waiter.count) {
      waiters.splice(waiters.indexOf(waiter), 1);
      waiter.resolve();
    }
  }
}

function finishReasonOf(
  cutOff: true | undefined,
  callCount: number,
): 'length' | 'tool-calls' | 'stop' {
  if (cutOff) return 'length';

  return callCount > 0 ? 'tool-calls' : 'stop';
}

/**
 * Answers a call as the provider would stream it: after the latch (if any), each text part goes to
 * `onText` in order, then, after `latchAfterText` (if any), the generation with the tool calls
 * `toolCalls` makes and the usage.
 */
async function streamAnswer(
  answer: ScriptedAnswer,
  { signal, onText, onToolArgs }: StreamTurnOptions,
  toolCalls: () => AgentToolCall[],
): Promise<AgentTurnGeneration> {
  await answer.latch?.pass(signal);
  signal.throwIfAborted();

  const parts =
    typeof answer.text === 'string' ? [answer.text] : (answer.text ?? []);

  for (const part of parts) {
    if (part !== '') onText(part);
  }

  await answer.latchAfterText?.pass(signal);
  signal.throwIfAborted();
  const calls = toolCalls();

  for (const call of calls) {
    onToolArgs?.({
      callId: call.toolCallId,
      tool: call.toolName,
      text: JSON.stringify(call.args),
    });
  }

  return {
    finishReason: finishReasonOf(answer.cutOff, calls.length),
    text: parts.join(''),
    reasoning: [],
    toolCalls: calls,
    usage: { ...DEFAULT_USAGE, ...answer.usage },
  };
}

/** A one-off `completeText` call: `ModelClient` names it `complete-text`, an agent's turn by its agent. */
export const isTextCompletion = (
  call: Pick<AgentTurnCall, 'agentName'>,
): boolean => call.agentName === 'complete-text';

export function createScriptedModel(): ScriptedModel {
  const scripts: ScriptState[] = [];
  const calls: RecordedModelCall[] = [];
  let nextCallId = 0;

  /** The latest words of a person that equal a script's task decide; else the definition name; else a defect of the test. */
  function scriptOf(call: AgentTurnCall): ScriptState {
    for (const message of conversationMessages(call.messages).reverse()) {
      if (message.role !== 'user') continue;

      const text = typedText(message.content);

      const byTask = scripts.find(
        (state) => 'task' in state.key && state.key.task === text,
      );

      if (byTask !== undefined) return byTask;
    }

    const byAgent = scripts.find(
      (state) => 'agent' in state.key && state.key.agent === call.agentName,
    );

    if (byAgent !== undefined) return byAgent;

    throw new Error(`No script answers a call of agent ${call.agentName}`);
  }

  const textCalls: RecordedTextCall[] = [];
  const textWaiters: { count: number; resolve: () => void }[] = [];
  let textReply: ScriptedAnswer | ScriptedModelError | undefined;

  /** Answers a `completeText` call from the text script. */
  async function answerText(
    call: AgentTurnCall,
    options: StreamTurnOptions,
  ): Promise<AgentTurnGeneration> {
    const prompt = call.messages[0];

    textCalls.push({
      model: call.model,
      system: call.instructions,
      prompt: prompt?.role === 'user' ? userText(prompt.content) : '',
    });

    resolveWaiters(textWaiters, textCalls.length);

    if (textReply === undefined) {
      throw new Error('No text script answers a completeText call');
    }
    if (isModelError(textReply)) {
      throw providerError('completeText', textReply.statusCode, textReply.body);
    }

    return streamAnswer(textReply, options, () => []);
  }

  const turnClient: AgentTurnModelClient = {
    async streamTurn(call, options): Promise<AgentTurnGeneration> {
      if (isTextCompletion(call)) return answerText(call, options);

      const state = scriptOf(call);

      const recorded: RecordedModelCall = {
        agentName: call.agentName,
        model: call.model,
        reasoning: call.reasoning,
        instructions: call.instructions,
        messages: call.messages,
        temporaryMessage: call.temporaryMessage ?? null,
        toolNames: call.tools.map((tool) => tool.name),
        toolDescriptions: Object.fromEntries(
          call.tools.map((tool) => [tool.name, tool.description]),
        ),
        toolSchemas: Object.fromEntries(
          call.tools.map((tool): [string, unknown] => [
            tool.name,
            JSON.parse(tool.schema),
          ]),
        ),
        toolCallIds: [],
      };

      calls.push(recorded);
      state.calls.push(recorded);
      const index = state.calls.length - 1;
      resolveWaiters(state.waiters, state.calls.length);

      const reply = state.replies[index] ?? state.thereafter;
      if (reply === undefined) {
        throw new Error(
          `Script of ${describeKey(state.key)} has no answer for call ${index + 1}`,
        );
      }

      const answer =
        typeof reply === 'function' ? reply(call.messages, recorded) : reply;

      if (isModelError(answer)) {
        await answer.latch?.pass(options.signal);
        throw providerError(
          `agent ${call.agentName}`,
          answer.statusCode,
          answer.body,
        );
      }

      const generation = await streamAnswer(answer, options, () =>
        (answer.calls ?? []).map((scripted) => {
          nextCallId += 1;
          return {
            toolCallId: `call-${nextCallId}`,
            toolName: scripted.tool,
            args: scripted.args,
          };
        }),
      );

      recorded.toolCallIds.push(
        ...generation.toolCalls.map((toolCall) => toolCall.toolCallId),
      );

      return generation;
    },
  };

  return {
    turnClient,
    calls,
    completeText(reply) {
      textReply = reply;
      return {
        calls: textCalls,
        called(count) {
          if (textCalls.length >= count) return Promise.resolve();

          return new Promise<void>((resolve) =>
            textWaiters.push({ count, resolve }),
          );
        },
      };
    },
    script(key, replies, options = {}) {
      const state: ScriptState = {
        key,
        replies,
        thereafter: options.thereafter,
        calls: [],
        waiters: [],
      };

      scripts.push(state);
      return {
        calls: state.calls,
        called(count) {
          if (state.calls.length >= count) return Promise.resolve();

          return new Promise<void>((resolve) =>
            state.waiters.push({ count, resolve }),
          );
        },
      };
    },
  };
}

/** Input tokens the scripted embeddings report per text. */
const SCRIPTED_EMBEDDING_TOKENS_PER_TEXT = 10;

/** An embeddings request as the double received it; `apiKey` is the double registry's test key. */
export interface RecordedEmbeddingCall {
  /** `<provider>/<name at the provider>`: the catalogue id the service called. */
  readonly model: string;
  readonly apiKey: string | null;
  readonly texts: readonly string[];
  readonly inputType: EmbeddingInputType;
  readonly dimensions: number;
}

/**
 * The embeddings seam double, behind `EMBEDDING_CLIENT`: it stands below the service,
 * so the batches, ledger rows and checks are the package's own. The switches are read on every call.
 */
export interface ScriptedEmbeddings {
  readonly client: EmbeddingClient;
  /** Every request in order of arrival. */
  readonly calls: readonly RecordedEmbeddingCall[];
  /** The provider reports no token count. */
  withoutTokenCount: boolean;
  /** The vectors have this length instead of the requested dimensions; `null` — the requested ones. */
  vectorLength: number | null;
  /** Every request is rejected as the provider client does, with this status and body; `null` — none. */
  failure: { readonly statusCode: number; readonly body?: string } | null;
  /**
   * The vector of a text on a model (the catalogue id), over the length rule: closeness by meaning is
   * arranged by the text; `null` — the length rule. Its length is the test's, `vectorLength` does not apply.
   */
  vectorOf: ((text: string, model: string) => readonly number[]) | null;
}

/**
 * Answers each text with `vectorOf`'s vector, or else with a vector whose component `j` is the text's length
 * plus `j` — not of unit length, so the service's scaling shows — and `SCRIPTED_EMBEDDING_TOKENS_PER_TEXT`
 * input tokens per text.
 */
export function createScriptedEmbeddings(): ScriptedEmbeddings {
  const calls: RecordedEmbeddingCall[] = [];

  const scripted: ScriptedEmbeddings = {
    calls,
    withoutTokenCount: false,
    vectorLength: null,
    failure: null,
    vectorOf: null,
    client: {
      async embed({
        connection,
        modelName,
        texts,
        inputType,
        dimensions,
        signal,
      }) {
        signal.throwIfAborted();
        const model = `${connection.name}/${modelName}`;

        calls.push({
          model,
          apiKey: connection.apiKey,
          texts,
          inputType,
          dimensions,
        });

        const { failure, vectorOf } = scripted;
        if (failure !== null) {
          throw providerError(
            `embeddings of ${model}`,
            failure.statusCode,
            failure.body,
          );
        }

        const length = scripted.vectorLength ?? dimensions;

        const byLength = (text: string) =>
          Array.from({ length }, (_, index) => text.length + index);

        return {
          vectors: texts.map((text) =>
            vectorOf === null ? byLength(text) : [...vectorOf(text, model)],
          ),
          inputTokens: scripted.withoutTokenCount
            ? null
            : texts.length * SCRIPTED_EMBEDDING_TOKENS_PER_TEXT,
        };
      },
    },
  };

  return scripted;
}

/** The vector store double: the store's operations and the vectors it holds, by record id. */
export interface VectorStoreDouble extends VectorStore {
  readonly rows: ReadonlyMap<
    string,
    {
      readonly version: number;
      readonly model: string;
      readonly embedding: readonly number[];
    }
  >;
}

/**
 * A vector store kept in the process, in place of the Postgres table or an outside store: one vector per
 * record, closeness by the sum of the products of the coordinates.
 */
export function createVectorStoreDouble(): VectorStoreDouble {
  const rows = new Map<
    string,
    { version: number; model: string; embedding: readonly number[] }
  >();

  const onModel = (model: string, memoryIds: readonly string[]) =>
    memoryIds.flatMap((memoryId) => {
      const row = rows.get(memoryId);
      return row?.model === model ? [{ memoryId, ...row }] : [];
    });

  const closeness = (stored: readonly number[], asked: readonly number[]) =>
    stored.reduce((sum, value, index) => sum + value * (asked[index] ?? 0), 0);

  return {
    rows,
    async stored({ model }, memoryIds) {
      return onModel(model, memoryIds).map(({ memoryId, version }) => ({
        memoryId,
        version,
      }));
    },
    async upsert({ model }, vectors) {
      for (const { memoryId, version, embedding } of vectors) {
        rows.set(memoryId, { version, model, embedding });
      }
    },
    async nearest({ model }, { memoryIds, vector, limit }) {
      return onModel(model, memoryIds)
        .sort(
          (left, right) =>
            closeness(right.embedding, vector) -
            closeness(left.embedding, vector),
        )
        .slice(0, limit)
        .map(({ memoryId }) => ({ memoryId }));
    },
  };
}

/** The text of a user message: its content, or its text parts joined — what the scripted doubles match on. */
export function userText(
  content: Extract<AgentTurnMessage, { role: 'user' }>['content'],
): string {
  if (typeof content === 'string') return content;

  return content
    .flatMap((part) => (part.type === 'text' ? [part.text] : []))
    .join('');
}

/** Whether the message is the platform's; anyone else's text has the tag escaped, so none reads as one. */
function isPlatformMessage(message: AgentTurnMessage): boolean {
  return (
    message.role === 'user' &&
    userText(message.content).startsWith('<platform-message>')
  );
}

/** The platform's line before a compaction summary. */
export const SUMMARY_HEADING =
  'This is your own summary of the earlier part of this conversation; it replaces that part for you. ' +
  'The goal, constraints and agreements in it still apply.';

/** The platform's line before the text of a result that itself went as references to tools. */
export const OPENED_RESULT_HEADING =
  'From the platform, not from the user: the text of the result of your tool call named below. The tools the call opened are in your tool list.';

/** Whether the message is the text of a result that went as references to tools. */
function isResultText(message: AgentTurnMessage): boolean {
  return (
    message.role === 'user' &&
    userText(message.content).startsWith(OPENED_RESULT_HEADING)
  );
}

/** The messages of a call without those the platform wrote as a user: what the user, the agents and the tools said. */
export function conversationMessages(
  messages: readonly AgentTurnMessage[],
): AgentTurnMessage[] {
  return messages.filter(
    (message) => !isPlatformMessage(message) && !isResultText(message),
  );
}

/** The texts of the platform messages of a call, in order. */
export function platformMessages(
  messages: readonly AgentTurnMessage[],
): string[] {
  return messages.flatMap((message) =>
    message.role === 'user' && isPlatformMessage(message)
      ? [userText(message.content)]
      : [],
  );
}

/** Everything a call tells the model of the agent's state: the system text, then the platform messages in order. */
export function toldState(
  call: Pick<RecordedModelCall, 'instructions' | 'messages'>,
): string {
  return [call.instructions, ...platformMessages(call.messages)].join('\n\n');
}

/** The sent line and its line break at the start of a user's message, as the model reads it. */
const LEADING_SENT_LINE = /^\[Sent \d{4}-\d{2}-\d{2} \d{2}:\d{2}\]\n/;

/** The text of a user message as the user wrote it: `userText` without the sent line the model reads before it. */
export function typedText(
  content: Extract<AgentTurnMessage, { role: 'user' }>['content'],
): string {
  return userText(content).replace(LEADING_SENT_LINE, '');
}

export { LOAD_TOOLS_TOOL };

/**
 * A scripted compaction summary under the six headings, `done` under `Done` and `None.`
 * under the rest: the step takes it and stores it unchanged.
 */
export function scriptedSummary(done: string): string {
  return [
    'Goal\nNone.',
    'Constraints and agreements\nNone.',
    `Done\n${done}`,
    'Not done\nNone.',
    'Sources\nNone.',
    'Next step\nNone.',
  ].join('\n\n');
}

/** The first line of each list of what the agent may start, read, load and connect. */
export const CATALOGUE_HEADINGS = {
  agents: 'Agents you may start with start_agent, by name:',
  deepAgents: 'Deep agents you may start with start_deep_agent, by name:',
  skills: 'Skills you may read with read_skill, by name:',
  platformTools: 'Tools of the platform you may load with load_tools, by name:',
  servers:
    'Servers you may ask the user to connect with connect_server, by name:',
} as const;

const UNAVAILABLE_HEADING = 'Tools you cannot call now, by name:';

const SERVER_HEADING =
  /^Tools of server [a-z0-9-]+ you may load with load_tools, by name:$/;

/** The line a section that is no more goes as; it quotes the section's first line. */
const GONE_LINE = /^No longer in effect: "(.+)"\. /;

/**
 * The lists a call tells the model of by the time it answers, each under its heading: the newest text of a list
 * replaces the earlier one, and a list that is no longer in effect is gone.
 */
function toldLists(
  call: Pick<RecordedModelCall, 'instructions' | 'messages'>,
): Map<string, string[]> {
  const lines = toldState(call).split('\n');
  const lists = new Map<string, string[]>();

  for (const [index, line] of lines.entries()) {
    const gone = GONE_LINE.exec(line)?.[1];
    if (gone !== undefined) lists.delete(gone);
    if (!lines[index + 1]?.startsWith('<data ')) continue;

    const end = lines.indexOf('</data>', index);

    lists.set(
      line,
      lines
        .slice(index + 2, end)
        .filter((item) => item.startsWith('- '))
        .map((item) => item.slice(2)),
    );
  }

  return lists;
}

/** The lines of the list under its heading (`CATALOGUE_HEADINGS`) as a call tells the model of it now; none without it. */
export function listUnder(
  call: Pick<RecordedModelCall, 'instructions' | 'messages'>,
  heading: string,
): string[] {
  return toldLists(call).get(heading) ?? [];
}

/** Whether a section, by its first line, is in force for a call: the model was told of it and not of its end since. */
export function sectionInForce(
  call: Pick<RecordedModelCall, 'instructions' | 'messages'>,
  heading: string,
): boolean {
  const lines = toldState(call).split('\n');
  return (
    lines.lastIndexOf(heading) >
    lines.findLastIndex((line) => GONE_LINE.exec(line)?.[1] === heading)
  );
}

/**
 * The names of the deferred tools a call tells the model it may load: the platform's, then each server's by its name,
 * whichever list the model was told of first.
 */
export function catalogueOf(call: RecordedModelCall): string[] {
  const lists = toldLists(call);

  const servers = [...lists.keys()]
    .filter((heading) => SERVER_HEADING.test(heading))
    .sort();

  return [CATALOGUE_HEADINGS.platformTools, ...servers].flatMap((heading) =>
    (lists.get(heading) ?? []).map((line) => line.split(' — ')[0] ?? ''),
  );
}

/**
 * The tools the model of a call can reach: the names its list holds and those it may load instead of `load_tools`, each
 * once, without the ones it is told it cannot call now — what an access test compares, whether an MCP tool is loaded or
 * only listed.
 */
export function availableTools(call: RecordedModelCall | undefined): string[] {
  if (call === undefined) return [];

  const unavailable = listUnder(call, UNAVAILABLE_HEADING);

  const names = call.toolNames.flatMap((name) =>
    name === LOAD_TOOLS_TOOL ? catalogueOf(call) : [name],
  );

  return [...new Set(names)].filter((name) => !unavailable.includes(name));
}

/**
 * A model input as short literal lines: `user: <text>`, `assistant: <text> [<tool>, …]`,
 * `tool: <tool>, …` — what the tests compare with expected literals. Platform messages are left out
 * (`platformMessages` gives them).
 */
export function inputLines(messages: readonly AgentTurnMessage[]): string[] {
  return conversationMessages(messages).map((message) => {
    switch (message.role) {
      case 'user':
        return `user: ${typedText(message.content)}`;
      case 'assistant':
        return `assistant: ${message.content} [${message.toolCalls.map((call) => call.toolName).join(', ')}]`;
      case 'tool':
        return `tool: ${message.results.map((result) => result.toolName).join(', ')}`;
    }
  });
}

/** What the access gate double answers (plan Notes 6): the shape of the old access table plus literal prices. */
export interface AccessGateDoubleOptions {
  /** `{ <owner id> | '*': [<server>, …] }`: every tool of a listed server is allowed; no row — no servers. */
  readonly servers?: Readonly<Record<string, readonly string[]>>;
  /** The catalogue: a model with a price is allowed at it, any other is `model_not_connected`. */
  readonly prices: Readonly<Record<string, ModelPrice>>;
  /**
   * Owners the gate answers `owner_disabled` for, tools and models alike; read on every question, so a
   * test may refuse an owner mid-run by adding to the array it passed.
   */
  readonly refusedOwners?: readonly string[];
  /** A refusal per model for every owner, such as `quota_exhausted`; it goes before the catalogue. */
  readonly refusedModels?: Readonly<Record<string, ModelRefusal>>;
  /**
   * `{ <owner id>: { <model>: <refusal> } }`: a refusal of a model for one owner, before `refusedModels`;
   * read on every question, so a test may withdraw a model from an owner mid-run by adding to the object.
   */
  readonly ownerModelRefusals?: Readonly<
    Record<string, Readonly<Record<string, ModelRefusal>>>
  >;
  /** Models with the reasoning levels `low`, `medium`, `high` in the catalogue; none by default. */
  readonly reasoningModels?: readonly string[];
  /** Models the catalogue marks as seeing images; none by default. */
  readonly visionModels?: readonly string[];
  /** The default chat model; `null` (no model chosen) by default. */
  readonly defaultChatModel?: string | null;
  /**
   * `{ <model>: <limits> }`: the context window and the longest answer an allowed verdict on the model carries; a
   * model not listed has neither. Read on every question, so a test may change them
   * mid-run.
   */
  readonly contextLimits?: Readonly<
    Record<
      string,
      Pick<AllowedVerdict, 'contextWindowTokens' | 'maxOutputTokens'>
    >
  >;
  /**
   * What `embedding` answers an owner that is not refused; `model_not_configured` by default. Asked on every
   * question, so a test may switch the embedding model, or take it away, mid-run.
   */
  readonly embedding?: () => EmbeddingVerdict;
}

type ModelRefusal = Extract<ModelVerdict, { readonly kind: 'refused' }>;
type AllowedVerdict = Extract<ModelVerdict, { readonly kind: 'allowed' }>;

/** Row of the `servers` option whose servers every owner has. */
const EVERY_OWNER = '*';

/**
 * An `AccessGate` for the package's tests (a double of the package's own contract): rights by
 * server from a table, prices from literals, no database. `apps/api` implements the real one over its tables.
 */
export function createAccessGateDouble(
  options: AccessGateDoubleOptions,
): AccessGate {
  const disabled = (ownerId: string): boolean =>
    options.refusedOwners?.includes(ownerId) === true;

  const serversOf = (ownerId: string): ReadonlySet<string> =>
    new Set([
      ...(options.servers?.[ownerId] ?? []),
      ...(options.servers?.[EVERY_OWNER] ?? []),
    ]);

  return {
    async tools(ownerId) {
      if (disabled(ownerId)) return { kind: 'owner_disabled' };

      const servers = serversOf(ownerId);
      return {
        kind: 'allowed',
        allows: ({ server }) => servers.has(server),
      };
    },
    async model(ownerId, model) {
      if (disabled(ownerId)) {
        return { kind: 'refused', reason: 'owner_disabled' };
      }

      const refusal =
        options.ownerModelRefusals?.[ownerId]?.[model] ??
        options.refusedModels?.[model];

      if (refusal !== undefined) return refusal;

      const price = options.prices[model];
      return price === undefined
        ? { kind: 'refused', reason: 'model_not_connected' }
        : {
            kind: 'allowed',
            price,
            reasoningLevels:
              options.reasoningModels?.includes(model) === true
                ? ['low', 'medium', 'high']
                : [],
            vision: options.visionModels?.includes(model) === true,
            pdfInput: false,
            maxOutputTokens:
              options.contextLimits?.[model]?.maxOutputTokens ?? null,
            contextWindowTokens:
              options.contextLimits?.[model]?.contextWindowTokens ?? null,
          };
    },
    async defaultChatModel() {
      return options.defaultChatModel ?? null;
    },
    async embedding(ownerId) {
      if (ownerId !== null && disabled(ownerId)) {
        return { kind: 'refused', reason: 'owner_disabled' };
      }

      return (
        options.embedding?.() ?? {
          kind: 'refused',
          reason: 'model_not_configured',
        }
      );
    },
    async mayTrainOwnAgents(ownerId) {
      return !disabled(ownerId);
    },
    async chatModels(ownerId) {
      if (disabled(ownerId)) return [];

      return Object.entries(options.prices).map(
        ([id, { prices, longContext }]): ChatCatalogModel => ({
          id,
          name: id,
          purpose: 'chat',
          prices,
          longContext,
          reasoningLevels:
            options.reasoningModels?.includes(id) === true
              ? ['low', 'medium', 'high']
              : [],
          vision: options.visionModels?.includes(id) === true,
          contextWindowTokens:
            options.contextLimits?.[id]?.contextWindowTokens ?? null,
          maxOutputTokens: options.contextLimits?.[id]?.maxOutputTokens ?? null,
          toolCalling: true,
          pdfInput: false,
          description: null,
          main: false,
          enabled: true,
          provider: id.split('/')[0]!,
        }),
      );
    },
  };
}

/** The key of every ready provider of the registry double. */
const DOUBLE_PROVIDER_KEY = 'test-provider-key';

/**
 * The provider registry as `ModelClient` and the start read it (a double of the package's own
 * contract), without a database. `states` names the registered providers and the state of each; any other
 * name is `missing`. A provider named after a kind (`anthropic`, `gemini`, `openai_compatible`) is of that
 * kind, any other is `anthropic`. Read on every call, so a test may change a state mid-run.
 */
export function createProviderRegistryDouble(
  states: Readonly<Record<string, ModelProviderState>>,
): Pick<AgentsProviders, 'readyConnection' | 'readiness'> {
  return {
    async readyConnection(model) {
      const name = modelProvider(model);
      const state = states[name];
      if (state !== 'ready') {
        return { kind: 'refused', reason: `provider_${state ?? 'missing'}` };
      }

      const kind = ModelProviderKindSchema.safeParse(name);
      return {
        kind: 'ready',
        connection: {
          name,
          kind: kind.success ? kind.data : 'anthropic',
          baseUrl: `http://${name}.provider.test`,
          apiKey: DOUBLE_PROVIDER_KEY,
          enabled: true,
        },
      };
    },
    async readiness(names) {
      return new Map(
        names.map((name): [string, ProviderReadiness] => [
          name,
          states[name] ?? 'missing',
        ]),
      );
    },
  };
}

/** A record the library double holds: its kind and content, its owner and who sees it. */
export type LibraryDoubleRecord = StartableBody & {
  /** A fresh uuid when omitted. */
  readonly id?: string;
  readonly name: string;
  readonly description?: string;
  /** `null` — a system record. */
  readonly ownerId: string | null;
  /** The author's name; the owner id when omitted. */
  readonly ownerName?: string;
  /** Every user sees it. */
  readonly everyone?: boolean;
  /** Users besides the owner who see it. */
  readonly viewers?: readonly string[];
  /** The record has holders. */
  readonly shared?: boolean;
  readonly offerInChat?: boolean;
  readonly builtinKey?: string | null;
};

/** What `edit` changes; the kind of a new body must be the record's kind. */
export interface LibraryDoubleEdit {
  readonly name?: string;
  readonly description?: string;
  readonly body?: StartableBody;
}

/**
 * The `RecordLibrary` double (the `RecordLibrary` port): records and
 * their versions in memory, and the changes an author or an admin makes while runs go on. A record is visible
 * to its owner always, to others while they are its audience. A
 * version is never dropped: a removed record's conversations still read theirs.
 *
 * Given a database (`useDatabase`), the double writes the rows of every agent and version it gives out into
 * `agents` and `agent_versions` at the first read that gives them out (`ON CONFLICT (id) DO NOTHING`), so a
 * conversation's foreign key on its version holds, and reads a version it does not hold from there — the
 * version another process's double wrote. The agent rows carry a deletion mark and no key: they take no
 * unique name or key of the shared test database, and who sees what is still decided here, in memory. The
 * owner of a row is the record's owner, so it must be a real user.
 */
export interface LibraryDouble extends RecordLibrary {
  /** Adds a record at version 1 and returns its id. */
  add(record: LibraryDoubleRecord): string;
  /** Saves a new version. */
  edit(recordId: string, change: LibraryDoubleEdit): void;
  remove(recordId: string): void;
  /**
   * Writes and reads the rows through `db` from now on; the returned release stops that, unless another
   * database was given since.
   */
  useDatabase(db: Database): () => void;
  /** Every `resolve` call in order: who asked for which record. */
  readonly resolveCalls: readonly {
    readonly viewerId: string;
    readonly recordId: string;
  }[];
}

interface StoredRecord {
  readonly id: string;
  name: string;
  description: string;
  /** The id of the active version: always the newest. */
  versionId: string;
  readonly ownerId: string | null;
  readonly ownerName: string;
  readonly everyone: boolean;
  readonly viewers: ReadonlySet<string>;
  readonly shared: boolean;
  readonly offerInChat: boolean;
  readonly builtinKey: string | null;
}

/** An agent row the double writes: what it was when it gave the agent out first. */
interface AgentRowOf {
  readonly id: string;
  readonly kind: StartableBody['kind'];
  readonly ownerId: string | null;
  readonly name: string;
  readonly description: string;
}

export function createLibraryDouble(): LibraryDouble {
  let db: Database | null = null;
  const records = new Map<string, StoredRecord>();
  /** Every version of every record ever added, by id; never dropped. */
  const versions = new Map<string, AgentVersion>();
  /** The agent of each version, as the row is written. */
  const agentOfVersion = new Map<string, AgentRowOf>();
  const written = new Set<string>();
  const resolveCalls: { viewerId: string; recordId: string }[] = [];

  function stored(recordId: string): StoredRecord {
    const record = records.get(recordId);
    if (record === undefined) {
      throw new Error(`The library double holds no record ${recordId}`);
    }

    return record;
  }

  function versionOf(versionId: string): AgentVersion {
    const version = versions.get(versionId);
    if (version === undefined) {
      throw new Error(`The library double holds no version ${versionId}`);
    }

    return version;
  }

  function addVersion(record: StoredRecord, body: StartableBody): string {
    const previous = versions.get(record.versionId);

    const version: AgentVersion = {
      id: randomUUID(),
      agentId: record.id,
      number: previous === undefined ? 1 : previous.number + 1,
      personalOwnerId: record.ownerId,
      ...structuredClone(body),
    };

    versions.set(version.id, version);

    agentOfVersion.set(version.id, {
      id: record.id,
      kind: body.kind,
      ownerId: record.ownerId,
      name: record.name,
      description: record.description,
    });

    return version.id;
  }

  /** Writes the agent row and the version row of `versionId` once; without a database, nothing. */
  async function persist(versionId: string): Promise<void> {
    if (db === null || written.has(versionId)) return;

    const version = versionOf(versionId);
    const agent = agentOfVersion.get(versionId);
    if (agent === undefined) {
      throw new Error(
        `The library double has no agent of version ${versionId}`,
      );
    }
    if (!written.has(agent.id)) {
      await db
        .insert(agents)
        .values({ ...agent, deletedAt: new Date() })
        .onConflictDoNothing({ target: agents.id });

      written.add(agent.id);
    }

    await db
      .insert(agentVersions)
      .values({
        id: version.id,
        agentId: version.agentId,
        number: version.number,
        content: version.content,
      })
      .onConflictDoNothing({ target: agentVersions.id });

    written.add(versionId);
  }

  function visibleTo(record: StoredRecord, viewerId: string): boolean {
    if (record.ownerId === viewerId) return true;

    return record.everyone || record.viewers.has(viewerId);
  }

  function headerOf(
    record: StoredRecord,
    viewerId: string | null,
  ): RecordHeader {
    const version = versionOf(record.versionId);
    return {
      id: record.id,
      kind: version.kind,
      name: record.name,
      description: record.description,
      version: version.number,
      versionId: version.id,
      builtinKey: record.builtinKey,
      author:
        record.ownerId === null
          ? null
          : { id: record.ownerId, name: record.ownerName, disabled: false },
      mine: viewerId !== null && record.ownerId === viewerId,
      shared: record.shared,
      offerInChat: record.offerInChat,
    };
  }

  async function resolvedOf(
    record: StoredRecord,
    viewerId: string | null,
  ): Promise<ResolvedAgent> {
    await persist(record.versionId);
    const { kind: _kind, ...header } = headerOf(record, viewerId);
    const version = versionOf(record.versionId);

    const body: StartableBody =
      version.kind === 'agent'
        ? { kind: 'agent', content: structuredClone(version.content) }
        : { kind: 'deep_agent', content: structuredClone(version.content) };

    return { ...header, ...body };
  }

  return {
    resolveCalls,
    add(record) {
      const id = record.id ?? randomUUID();
      if (records.has(id)) {
        throw new Error(`The library double already holds record ${id}`);
      }

      const body: StartableBody =
        record.kind === 'agent'
          ? { kind: 'agent', content: record.content }
          : { kind: 'deep_agent', content: record.content };

      const stored: StoredRecord = {
        id,
        name: record.name,
        description: record.description ?? `${record.name} description`,
        versionId: '',
        ownerId: record.ownerId,
        ownerName: record.ownerName ?? record.ownerId ?? 'system',
        everyone: record.everyone ?? false,
        viewers: new Set(record.viewers ?? []),
        shared: record.shared ?? false,
        offerInChat: record.offerInChat ?? false,
        builtinKey: record.builtinKey ?? null,
      };

      stored.versionId = addVersion(stored, body);
      records.set(id, stored);
      return id;
    },
    edit(recordId, change) {
      const record = stored(recordId);
      const current = versionOf(record.versionId);
      if (change.body !== undefined && change.body.kind !== current.kind) {
        throw new Error(
          `Record ${recordId} is a ${current.kind}, not a ${change.body.kind}`,
        );
      }

      record.name = change.name ?? record.name;
      record.description = change.description ?? record.description;

      const body: StartableBody =
        change.body ??
        (current.kind === 'agent'
          ? { kind: 'agent', content: current.content }
          : { kind: 'deep_agent', content: current.content });

      record.versionId = addVersion(record, body);
    },
    remove(recordId) {
      stored(recordId);
      records.delete(recordId);
    },
    useDatabase(database) {
      db = database;

      return () => {
        if (db === database) db = null;
      };
    },
    async resolve(viewerId, recordId) {
      resolveCalls.push({ viewerId, recordId });
      const record = records.get(recordId);
      if (record === undefined || !visibleTo(record, viewerId)) return null;

      return resolvedOf(record, viewerId);
    },
    async resolveBuiltin(builtinKey) {
      const record = [...records.values()].find(
        (candidate) => candidate.builtinKey === builtinKey,
      );

      if (record === undefined) {
        throw new Error(
          `The library double holds no default agent ${builtinKey}`,
        );
      }

      return resolvedOf(record, null);
    },
    // The double holds agents and deep agents only: every version id it holds is not a skill's, so none answers.
    async skills() {
      return [];
    },
    async attachableSkills() {
      return [];
    },
    async listVisible(viewerId) {
      const visible = [...records.values()].filter((record) =>
        visibleTo(record, viewerId),
      );

      for (const record of visible) await persist(record.versionId);
      return visible.map((record) => headerOf(record, viewerId));
    },
    async cliAgentNames() {
      return [...records.values()]
        .filter((record) => cliExecutorOf(versionOf(record.versionId)) !== null)
        .map(({ name }) => ({
          plain: name.slice(name.indexOf(':') + 1),
          listed: name,
        }));
    },
    async version(versionId) {
      if (versions.has(versionId)) {
        await persist(versionId);
        return structuredClone(versionOf(versionId));
      }
      if (db === null) {
        throw new Error(`The library double holds no version ${versionId}`);
      }

      const row = await new AgentsRepository(new Db(db)).findVersion(versionId);
      if (row === undefined) {
        throw new Error(`The database holds no agent version ${versionId}`);
      }

      const identity = {
        id: row.id,
        agentId: row.agentId,
        number: row.number,
        personalOwnerId: row.pluginId === null ? row.ownerId : null,
      };

      return RecordKindSchema.parse(row.kind) === 'agent'
        ? {
            ...identity,
            kind: 'agent',
            content: AgentContentSchema.parse(row.content),
          }
        : {
            ...identity,
            kind: 'deep_agent',
            content: DeepAgentContentSchema.parse(row.content),
          };
    },
  };
}

/** A tool call of an agent as the integration tests assert it: the call of its answer with what its records say. */
export interface ToolCallRow {
  readonly taskId: string;
  readonly callId: string;
  readonly answerSeq: number;
  readonly position: number;
  readonly tool: string;
  readonly server: string | null;
  readonly args: unknown;
  readonly state: ToolCallState;
  readonly outcome: ToolOutcome | null;
  readonly refusalReason: ToolRefusalReason | null;
  readonly refusalDetail: RefusalDetail | null;
  readonly resultText: string | null;
  readonly childTaskId: string | null;
  readonly startedAt: Date | null;
  readonly finishedAt: Date | null;
  readonly output: string | null;
}

/**
 * The tool calls of an agent, by answer and position, folded from its whole history in `messages`
 * (every entry after `seq` 0) by the package's own `foldCalls` — one row per call, whatever was compacted since.
 */
export async function toolCallRowsOf(
  db: Database,
  agentId: string,
): Promise<ToolCallRow[]> {
  const entries = await new History(new MessagesRepository(new Db(db))).after(
    agentId,
    0,
  );

  return foldCalls(entries).map(({ sentAt, result, ...call }) => {
    const startedAt = sentAt ?? result?.startedAt ?? null;
    return {
      taskId: agentId,
      ...call,
      outcome: result?.outcome ?? null,
      refusalReason: result?.refusalReason ?? null,
      refusalDetail: result?.refusalDetail ?? null,
      resultText: result?.text ?? null,
      childTaskId: result?.childTaskId ?? null,
      startedAt: startedAt === null ? null : new Date(startedAt),
      finishedAt:
        result?.finishedAt == null ? null : new Date(result.finishedAt),
      output: result?.output ?? null,
    };
  });
}

/**
 * MCP servers of the tests in the registry. The tests run on the developer's
 * database, whose registry holds the developer's own `logs`, `backoffice` and `tracker` (`seed:mcp`), so a
 * test never registers those names: every server of a test run is `<source>-t<runId>` (`runName` of the
 * suite's `mcp-servers.ts`), and the suite's global setup deletes the run's servers in its teardown.
 */

/**
 * The OAuth return address of `server` the tests register and connect with. The tests never open it: a
 * connecting test reads the code, and the server of the address, from the authorization server's redirect.
 */
export function mcpRedirectUrl(server: string): string {
  return `http://localhost:3000/api/mcp/oauth/callback/${encodeURIComponent(server)}`;
}

/** The registry part of the package the server helpers need. */
interface McpOf {
  readonly mcp: McpRegistry;
}

export interface TestServer {
  readonly name: string;
  readonly url: string;
  readonly mode: McpServerMode;
  /** Required for `shared`. */
  readonly sharedToken?: string;
}

/** Deletes the server named `name` when the registry has it. */
export async function removeServer(agents: McpOf, name: string): Promise<void> {
  try {
    await agents.mcp.remove(name);
  } catch (error) {
    if (!(
      error instanceof McpError &&
      error.code === McpErrorCode.MCP_SERVER_NOT_FOUND
    )) {
      throw error;
    }
  }
}

/**
 * Registers `server` through the registry (the server check included), replacing a row of the same name
 * left by an earlier harness of the run, which may point at a stopped fixture process.
 */
export async function registerServer(
  agents: McpOf,
  server: TestServer,
): Promise<McpServerWrite> {
  await removeServer(agents, server.name);

  const common = {
    name: server.name,
    url: server.url,
    redirectUrl: mcpRedirectUrl(server.name),
  };

  if (server.mode === 'oauth') {
    return agents.mcp.register({ ...common, mode: 'oauth' });
  }
  if (server.sharedToken === undefined) {
    throw new Error(`Shared server ${server.name} needs a shared token`);
  }

  return agents.mcp.register({
    ...common,
    mode: 'shared',
    sharedToken: server.sharedToken,
  });
}

/**
 * Registers the run's server of each source, named by `nameOf` (the suite's `runName`), at the fixture
 * process's shared-token path.
 */
export async function registerFixtureServers(
  agents: McpOf,
  fixture: FixtureProcess,
  sources: readonly FixtureSource[],
  nameOf: (source: FixtureSource) => string,
): Promise<void> {
  for (const source of sources) {
    await registerServer(agents, {
      name: nameOf(source),
      url: fixture.sharedUrl(source),
      mode: 'shared',
      sharedToken: FIXTURE_SHARED_TOKEN,
    });
  }
}

/** A database whose every query resolves to no rows. */
export function emptyDatabase(): Database {
  const query: object = new Proxy(() => {}, {
    get: (_target, property) =>
      property === 'then'
        ? (resolve: (rows: unknown[]) => void) => resolve([])
        : query,
    apply: () => query,
  });

  return query as Database;
}

/** The usage of a short model answer, the one a ledger row is checked against. */
export const FIXTURE_USAGE: CallUsage = {
  inputTokens: 10,
  outputTokens: 2,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
};

/** The verdict that allows a model, with a price its ledger row must carry unchanged. */
export const ALLOWED_VERDICT = {
  kind: 'allowed',
  price: {
    prices: {
      inputUsdPerMTok: 3,
      outputUsdPerMTok: 15,
      cacheReadUsdPerMTok: 0.3,
      cacheWriteUsdPerMTok: 3.75,
    },
    longContext: null,
  },
  reasoningLevels: [],
  vision: false,
  pdfInput: false,
  maxOutputTokens: null,
  contextWindowTokens: null,
} satisfies ModelVerdict;

/** The verdict of an owner whose monthly quota is spent. */
export const QUOTA_REFUSAL = {
  kind: 'refused',
  reason: 'quota_exhausted',
  spentUsd: 20,
  quotaUsd: 20,
  month: '2026-11',
} satisfies ModelVerdict;

/** A stored tool list item with the server's reading mark; `null` — the server gave none. */
export function listedTool(
  tool: string,
  readOnly: boolean | null,
): ListedMcpTool {
  return {
    name: `mcp__tracker__${tool}`,
    server: 'tracker',
    tool,
    description: '',
    inputSchema: { type: 'object' },
    readOnly,
    display: {},
  };
}

export const START_AGENT_ARGS = z.object({
  description: z.string(),
  agent: z.string(),
  prompt: z.string(),
});

type ModelClientArgs = ConstructorParameters<typeof ModelClient>;

/** A model client over the given doubles that reads no files. */
export function createTestModelClient(deps: {
  turnClient: ModelClientArgs[0];
  ledger: ModelClientArgs[1];
  logger: ModelClientArgs[2];
  access: ModelClientArgs[3];
  providers: ModelClientArgs[4];
  audit: ModelClientArgs[5];
  onTextDelta?: ModelClientArgs[7];
}): ModelClient {
  return new ModelClient(
    deps.turnClient,
    deps.ledger,
    deps.logger,
    deps.access,
    deps.providers,
    deps.audit,
    { bytesOf: async () => undefined },
    deps.onTextDelta ?? (() => {}),
  );
}

/** A user's message of a chat, with nothing attached. */
export function userMessageEntry(
  seq: number,
  text: string,
  createdAt: Date,
): HistoryEntry {
  return {
    seq,
    kind: 'user_message',
    createdAt,
    content: {
      text,
      tools: [],
      sentAt: null,
      files: [],
      mentions: [],
      context: null,
      installationId: null,
    },
  };
}

/** A message another agent sent. */
export function agentMessageEntry(
  seq: number,
  text: string,
  createdAt: Date,
): HistoryEntry {
  return {
    seq,
    kind: 'agent_message',
    createdAt,
    content: { text, agentId: 'parent-1' },
  };
}
