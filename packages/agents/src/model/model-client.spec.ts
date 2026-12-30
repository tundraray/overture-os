// KD-3 (offset), Flow 1 Failure handling (a failure after the answer began ends the call), Invariant 4 (a
// `completeText` call is a ledger row without `taskId`), Contract (extensions of the lower packages) (a failing
// hook is logged and does not break the step); an answered request is one ledger row, a request cut by a
// cancel or failed after its answer began is one with an estimate from UTF-8 bytes. The port, the gate, the
// provider registry and the ledger are doubles.
import { z } from 'zod';

import type { Logger } from '@overture-os/common';
import type { ModelPrice } from '@overture-os/contracts';
import {
  systemClock,
  type Clock,
  type ModelCallRecord,
} from '@overture-os/runtime';

import type {
  AccessDeniedEntry,
  AccessGate,
  AuditRecord,
  ModelVerdict,
} from '../access-gate';
import type { McpTool } from '../mcp/mcp-tool';
import { createProviderRegistryDouble } from '../testing';
import { toolDefinitionOf } from '../tools/tool-registry';

import {
  createMastraTurnClient,
  ProviderStreamError,
  type AgentTurnCall,
  type AgentTurnModelClient,
} from './mastra-turn';
import { ModelClient, type TextDelta } from './model-client';

/**
 * One attempt of the port: its reasoning parts, its text parts, then the provider status it fails with or the cancel
 * that cuts it, if any.
 */
interface PortAttempt {
  readonly reasoningParts?: readonly string[];
  readonly parts: readonly string[];
  readonly failWith?: number;
  /** The provider's error sent inside the stream, without an HTTP status. */
  readonly streamError?: string;
  readonly cancelled?: true;
  /** `stop` when absent. */
  readonly finishReason?: string;
}

const LEDGER_USAGE = {
  inputTokens: 10,
  outputTokens: 2,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
};

/** The price the allowing gate double answers with; the ledger row must carry it unchanged. */
const VERDICT_PRICE: ModelPrice = {
  prices: {
    inputUsdPerMTok: 3,
    outputUsdPerMTok: 15,
    cacheReadUsdPerMTok: 0.3,
    cacheWriteUsdPerMTok: 3.75,
  },
  longContext: null,
};

/** The verdict that allows a model at `VERDICT_PRICE`. */
const ALLOWED: ModelVerdict = {
  kind: 'allowed',
  price: VERDICT_PRICE,
  reasoningLevels: [],
  vision: false,
  pdfInput: false,
  maxOutputTokens: null,
  contextWindowTokens: null,
};

/** A gate that allows every model at `VERDICT_PRICE`, with `anthropic/claude-default` as the default chat model. */
const ALLOWING_GATE: Pick<AccessGate, 'model' | 'defaultChatModel'> = {
  model: async () => ALLOWED,
  defaultChatModel: async () => 'anthropic/claude-default',
};

/** The provider of every model of these tests, ready. */
const READY_PROVIDERS = createProviderRegistryDouble({ anthropic: 'ready' });

/** `cancel` aborts the call's signal: a `cancelled` attempt calls it after its parts and rejects as the port does. */
function portDouble(
  attempts: readonly PortAttempt[],
  cancel: () => void = () => {},
): AgentTurnModelClient {
  let calls = 0;
  return {
    async streamTurn(_call, { onText, onReasoning, signal }) {
      const attempt = attempts[calls];
      calls += 1;
      if (attempt === undefined)
        throw new Error(`No attempt ${calls} in the port double`);
      for (const part of attempt.reasoningParts ?? []) onReasoning?.(part);
      for (const part of attempt.parts) onText(part);
      if (attempt.cancelled) {
        cancel();
        signal.throwIfAborted();
      }
      if (attempt.failWith !== undefined) {
        const error = new Error(`provider status ${attempt.failWith}`);
        error.name = 'AI_APICallError';
        throw Object.assign(error, { statusCode: attempt.failWith });
      }
      if (attempt.streamError !== undefined)
        throw new ProviderStreamError(new Error(attempt.streamError), null);
      return {
        finishReason: attempt.finishReason ?? 'stop',
        text: attempt.parts.join(''),
        reasoning: [],
        toolCalls: [],
        usage: LEDGER_USAGE,
      };
    },
  };
}

type ModelClientArgs = ConstructorParameters<typeof ModelClient>;

/** `ModelClient` from named doubles; the real clock unless a test gives its own. */
function createModelClient(deps: {
  turnClient: ModelClientArgs[0];
  ledger: ModelClientArgs[1];
  logger: ModelClientArgs[2];
  access: ModelClientArgs[3];
  providers: ModelClientArgs[4];
  audit: ModelClientArgs[5];
  clock?: Clock;
  onTextDelta?: ModelClientArgs[8];
}): ModelClient {
  return new ModelClient(
    deps.turnClient,
    deps.ledger,
    deps.logger,
    deps.access,
    deps.providers,
    deps.audit,
    deps.clock ?? systemClock,
    { bytesOf: async () => undefined },
    deps.onTextDelta ?? (() => {}),
  );
}

function loggerDouble(): Logger & { warn: ReturnType<typeof vi.fn> } {
  const logger = {
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    child: () => logger,
  };
  return logger;
}

interface Row {
  readonly act: 'call' | 'completeText';
  readonly attempts: readonly PortAttempt[];
  readonly hookFails: boolean;
  readonly text: string;
  readonly deltas: readonly Pick<TextDelta, 'kind' | 'offset' | 'text'>[];
  readonly ledgerRows: readonly ModelCallRecord[];
  readonly hookWarnings: number;
  /** The call is the platform's spend (a nightly review); absent — the user's. */
  readonly platformSpend?: boolean;
}

const TURN_ROW = {
  ownerId: 'owner-1',
  taskId: 'agent-1',
  model: 'anthropic/claude-turn',
  price: VERDICT_PRICE,
  purpose: 'turn',
} as const;

describe('ModelClient streams text parts with running offsets, records a failed answer by its estimate, and survives a failing hook', () => {
  it.each<[string, Row]>([
    [
      'three parts of an answer carry offsets 0, len(p1), len(p1)+len(p2) and give one ledger row',
      {
        act: 'call',
        attempts: [{ parts: ['Hel', 'lo, ', 'world'] }],
        hookFails: false,
        text: 'Hello, world',
        deltas: [
          { kind: 'text', offset: 0, text: 'Hel' },
          { kind: 'text', offset: 3, text: 'lo, ' },
          { kind: 'text', offset: 7, text: 'world' },
        ],
        ledgerRows: [{ ...TURN_ROW, usage: LEDGER_USAGE }],
        hookWarnings: 0,
      },
    ],
    [
      'a part streamed, then a failure — model_error and one ledger row by the estimate (improvements AC-02.1)',
      {
        act: 'call',
        attempts: [
          { parts: ['Go — on'], failWith: 503 },
          { parts: ['Fresh', ' answer'] },
        ],
        hookFails: false,
        text: 'model_error 503',
        deltas: [{ kind: 'text', offset: 0, text: 'Go — on' }],
        // The request failed after its answer began, so it is a row: the request as input (an estimate),
        // the 7 streamed characters, the dash of three bytes, as 9 bytes — 3 tokens, not the 2 of a character count.
        ledgerRows: [
          {
            ...TURN_ROW,
            usage: {
              inputTokens: expect.any(Number),
              outputTokens: 3,
              cacheReadTokens: 0,
              cacheWriteTokens: 0,
            },
          },
        ],
        hookWarnings: 0,
      },
    ],
    [
      'an error the provider sent inside its stream is model_error, not a thrown step',
      {
        act: 'call',
        attempts: [
          { parts: [], streamError: 'mismatched closing tag: expected item' },
        ],
        hookFails: false,
        text: 'model_error null',
        deltas: [],
        ledgerRows: [],
        hookWarnings: 0,
      },
    ],
    [
      // daily-learning: the nightly review's spend is the platform's, so no user's month counts its row.
      "the platform's spend is a ledger row without an owner",
      {
        act: 'call',
        attempts: [{ parts: ['ok'] }],
        hookFails: false,
        text: 'ok',
        deltas: [{ kind: 'text', offset: 0, text: 'ok' }],
        ledgerRows: [{ ...TURN_ROW, ownerId: null, usage: LEDGER_USAGE }],
        hookWarnings: 0,
        platformSpend: true,
      },
    ],
    [
      'a hook that throws is a warning and the call still answers',
      {
        act: 'call',
        attempts: [{ parts: ['a', 'b'] }],
        hookFails: true,
        text: 'ab',
        deltas: [
          { kind: 'text', offset: 0, text: 'a' },
          { kind: 'text', offset: 1, text: 'b' },
        ],
        ledgerRows: [{ ...TURN_ROW, usage: LEDGER_USAGE }],
        hookWarnings: 2,
      },
    ],
    [
      'only reasoning parts, then a failure without reported usage — model_error and no ledger row (model-catalogue AC-15.2)',
      {
        act: 'call',
        attempts: [
          { reasoningParts: ['Let me ', 'think'], parts: [], failWith: 503 },
        ],
        hookFails: false,
        text: 'model_error 503',
        deltas: [
          { kind: 'reasoning', offset: 0, text: 'Let me ' },
          { kind: 'reasoning', offset: 7, text: 'think' },
        ],
        ledgerRows: [],
        hookWarnings: 0,
      },
    ],
    [
      'completeText writes a ledger row without taskId and gives no parts to the hook',
      {
        act: 'completeText',
        attempts: [{ parts: ['Ti', 'tle'] }],
        hookFails: false,
        text: 'Title',
        deltas: [],
        ledgerRows: [
          {
            ownerId: 'owner-1',
            model: 'anthropic/claude-default',
            price: VERDICT_PRICE,
            usage: LEDGER_USAGE,
            purpose: 'turn',
          },
        ],
        hookWarnings: 0,
      },
    ],
  ])('%s', async (_, row) => {
    const deltas: TextDelta[] = [];
    const ledgerRows: ModelCallRecord[] = [];
    const logger = loggerDouble();
    const clock: Clock = {
      now: () => new Date(0),
      setTimer: () => {
        throw new Error('ModelClient sets no timer');
      },
    };
    const client = createModelClient({
      turnClient: portDouble(row.attempts),
      ledger: {
        record: async (call) => {
          ledgerRows.push(call);
          return { callId: 'model-call-1', costUsd: 0 };
        },
      },
      providers: READY_PROVIDERS,
      logger,
      access: ALLOWING_GATE,
      audit: async () => {},
      onTextDelta: (delta) => {
        deltas.push(delta);
        if (row.hookFails) throw new Error('notify is down');
      },
      clock,
    });

    const text =
      row.act === 'call'
        ? await client
            .call({
              ownerId: 'owner-1',
              rootId: 'root-1',
              taskId: 'agent-1',
              agentName: 'chat',
              model: 'anthropic/claude-turn',
              instructions: 'You are a chat.',
              messages: [{ role: 'user', content: 'Hi' }],
              tools: [],
              streamsText: true,
              reasoning: 'off',
              payerId: row.platformSpend === true ? null : 'owner-1',
              purpose: 'turn',
              verdict: ALLOWED,
              signal: new AbortController().signal,
              logger,
            })
            .then((result) => {
              if (result.kind === 'answer') return result.text;
              return result.kind === 'model_error'
                ? `model_error ${result.statusCode}`
                : result.kind;
            })
        : await client.completeText({
            ownerId: 'owner-1',
            system: 'Write a title.',
            prompt: 'Hi',
            maxOutputTokens: 64,
            signal: new AbortController().signal,
          });

    expect(text).toBe(row.text);
    expect(
      deltas.map(({ kind, offset, text: part }) => ({
        kind,
        offset,
        text: part,
      })),
    ).toEqual(row.deltas);
    for (const delta of deltas) {
      expect(delta).toMatchObject({
        ownerId: 'owner-1',
        rootId: 'root-1',
        agentId: 'agent-1',
      });
    }
    expect(ledgerRows).toStrictEqual(row.ledgerRows);
    const hookWarnings = logger.warn.mock.calls.filter(
      ([message]) => message === 'text delta hook failed',
    );
    expect(hookWarnings).toHaveLength(row.hookWarnings);
    for (const [, fields] of hookWarnings) {
      expect(fields).toEqual({ agentId: 'agent-1', error: 'notify is down' });
    }
  });
});

interface VerdictRow {
  readonly act: 'call' | 'completeText';
  readonly verdict: ModelVerdict;
  /** Provider attempts; a refused call makes none. */
  readonly attempts: readonly PortAttempt[];
  /** The result kind of `call` (with the refusal reason), or `completeText`'s text or `rejects`. */
  readonly outcome: string;
  readonly providerCalls: number;
  /**
   * The ledger rows: the price and the usage — the provider's (`LEDGER_USAGE`), or for an unfinished attempt
   * the output tokens of its estimate; the input tokens of an estimate are counted from the sent request.
   */
  readonly ledgerRows: readonly {
    readonly price: ModelPrice;
    readonly estimatedOutputTokens?: number;
  }[];
  readonly audits: readonly AuditRecord[];
}

const QUOTA_REFUSAL: ModelVerdict = {
  kind: 'refused',
  reason: 'quota_exhausted',
  spentUsd: 20,
  quotaUsd: 20,
  month: '2026-11',
};

function deniedTitle(reason: string): AccessDeniedEntry {
  return {
    kind: 'access_denied',
    actor: 'owner-1',
    objectType: 'model',
    objectId: 'anthropic/claude-default',
    outcome: 'rejected',
    reason,
  };
}

// UC-6, DC-7, KD-3, KD-4. Provider rejections and their ledger rows: provider-rejection.spec.ts.
describe('the model verdict comes before the request: a refusal makes no call, a cancelled request is recorded by its estimate, and a refused title calls the audit hook once', () => {
  it.each<[string, VerdictRow]>([
    [
      'a refused call does not start: no provider call and no ledger row',
      {
        act: 'call',
        verdict: QUOTA_REFUSAL,
        attempts: [],
        outcome: 'not_started quota_exhausted',
        providerCalls: 0,
        ledgerRows: [],
        audits: [],
      },
    ],
    [
      'a call cancelled after its text and reasoning is estimated from both',
      {
        act: 'call',
        verdict: ALLOWED,
        // 8 bytes of reasoning and 4 of text: 3 tokens, where the text alone would give 1.
        attempts: [
          { reasoningParts: ['Thinking'], parts: ['Half'], cancelled: true },
        ],
        outcome: 'rejects',
        providerCalls: 1,
        ledgerRows: [{ price: VERDICT_PRICE, estimatedOutputTokens: 3 }],
        audits: [],
      },
    ],
    [
      'a title refused for the spent quota rejects and calls the audit hook once',
      {
        act: 'completeText',
        verdict: QUOTA_REFUSAL,
        attempts: [],
        outcome: 'rejects',
        providerCalls: 0,
        ledgerRows: [],
        audits: [deniedTitle('quota_exhausted')],
      },
    ],
    [
      'a title whose stream closed in the middle rejects, its row written',
      {
        act: 'completeText',
        verdict: ALLOWED,
        attempts: [{ parts: ['Half a ti'], finishReason: 'interrupted' }],
        outcome: 'rejects',
        providerCalls: 1,
        ledgerRows: [{ price: VERDICT_PRICE }],
        audits: [],
      },
    ],
    [
      'a title of a disabled owner rejects without the audit hook',
      {
        act: 'completeText',
        verdict: { kind: 'refused', reason: 'owner_disabled' },
        attempts: [],
        outcome: 'rejects',
        providerCalls: 0,
        ledgerRows: [],
        audits: [],
      },
    ],
  ])('%s', async (_, row) => {
    const verdictAsks: string[] = [];
    const ledgerRows: ModelCallRecord[] = [];
    let sent: AgentTurnCall | undefined;
    const audits: AuditRecord[] = [];
    let providerCalls = 0;
    const cancel = new AbortController();
    const port = portDouble(row.attempts, () =>
      cancel.abort(new Error('the step was cancelled')),
    );
    const logger = loggerDouble();
    const client = createModelClient({
      turnClient: {
        streamTurn: (call, options) => {
          providerCalls += 1;
          sent = call;
          return port.streamTurn(call, options);
        },
      },
      ledger: {
        record: async (call) => {
          ledgerRows.push(call);
          return { callId: 'model-call-1', costUsd: 0 };
        },
      },
      providers: READY_PROVIDERS,
      logger,
      access: {
        model: async (ownerId, model) => {
          verdictAsks.push(`${ownerId} ${model}`);
          return row.verdict;
        },
        defaultChatModel: async () => 'anthropic/claude-default',
      },
      audit: async (entry) => {
        audits.push(entry);
      },
      clock: {
        now: () => new Date(0),
        setTimer: (_ms, callback) => {
          queueMicrotask(callback);
          return () => {};
        },
      },
    });

    const outcome =
      row.act === 'call'
        ? await client
            .call({
              ownerId: 'owner-1',
              rootId: 'root-1',
              taskId: 'agent-1',
              agentName: 'chat',
              model: 'anthropic/claude-turn',
              instructions: 'You are a chat.',
              messages: [{ role: 'user', content: 'Hello' }],
              tools: [],
              streamsText: false,
              reasoning: 'off',
              payerId: 'owner-1',
              purpose: 'turn',
              verdict: row.verdict,
              signal: cancel.signal,
              logger,
            })
            .then(
              (result) =>
                result.kind === 'not_started'
                  ? `not_started ${result.verdict.reason}`
                  : result.kind,
              () => 'rejects',
            )
        : await client
            .completeText({
              ownerId: 'owner-1',
              system: 'Write a title.',
              prompt: 'Hi',
              maxOutputTokens: 64,
              signal: new AbortController().signal,
            })
            .catch(() => 'rejects');

    expect(outcome).toBe(row.outcome);
    // An agent's call goes with its step's verdict; only a title asks the gate.
    expect(verdictAsks).toEqual(
      row.act === 'call' ? [] : ['owner-1 anthropic/claude-default'],
    );
    expect(providerCalls).toBe(row.providerCalls);
    // The input of an estimate is the sent request in UTF-8 bytes, four to a token (these calls have no tools).
    const sentBytes =
      sent === undefined
        ? 0
        : Buffer.byteLength(sent.instructions, 'utf8') +
          Buffer.byteLength(JSON.stringify([sent.messages, []]), 'utf8');
    expect(ledgerRows.map(({ price, usage }) => ({ price, usage }))).toEqual(
      row.ledgerRows.map(({ price, estimatedOutputTokens }) => ({
        price,
        usage:
          estimatedOutputTokens === undefined
            ? LEDGER_USAGE
            : {
                inputTokens: Math.ceil(sentBytes / 4),
                outputTokens: estimatedOutputTokens,
                cacheReadTokens: 0,
                cacheWriteTokens: 0,
              },
      })),
    );
    expect(audits).toEqual(row.audits);
  });
});

// Red if a refusal reads as an empty answer: the turn ends in silence, and its message goes with every later request.
it('an answer the model declined to give is an error with its own reason', async () => {
  const logger = loggerDouble();
  const client = createModelClient({
    turnClient: {
      streamTurn: async () => ({
        finishReason: 'content-filter',
        text: '',
        reasoning: [],
        toolCalls: [],
        usage: LEDGER_USAGE,
      }),
    },
    ledger: { record: async () => ({ callId: 'model-call-1', costUsd: 0 }) },
    providers: READY_PROVIDERS,
    logger,
    access: ALLOWING_GATE,
    audit: async () => {},
  });

  const result = await client.call({
    ownerId: 'owner-1',
    rootId: 'root-1',
    taskId: 'agent-1',
    agentName: 'chat',
    model: 'anthropic/claude-turn',
    instructions: 'You are a chat.',
    messages: [{ role: 'user', content: 'Hi' }],
    tools: [],
    streamsText: false,
    reasoning: 'off',
    payerId: 'owner-1',
    purpose: 'turn',
    verdict: ALLOWED,
    signal: new AbortController().signal,
    logger,
  });

  expect(result).toMatchObject({
    kind: 'model_error',
    reason: 'model_refused',
  });
});

/** A Messages API event stream that reasons, then ends at the output limit with neither text nor a call. */
function reasoningToTheLimit(): Response {
  const events: ({ readonly type: string } & Record<string, unknown>)[] = [
    {
      type: 'message_start',
      message: {
        id: 'msg_probe',
        type: 'message',
        role: 'assistant',
        model: 'claude-turn',
        content: [],
        stop_reason: null,
        stop_sequence: null,
        usage: { input_tokens: 12, output_tokens: 1 },
      },
    },
    {
      type: 'content_block_start',
      index: 0,
      content_block: { type: 'thinking', thinking: '' },
    },
    {
      type: 'content_block_delta',
      index: 0,
      delta: { type: 'thinking_delta', thinking: 'Let me think' },
    },
    { type: 'content_block_stop', index: 0 },
    {
      type: 'message_delta',
      delta: { stop_reason: 'max_tokens', stop_sequence: null },
      usage: { output_tokens: 100 },
    },
    { type: 'message_stop' },
  ];
  return new Response(
    events
      .map(
        (event) => `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`,
      )
      .join(''),
    { headers: { 'content-type': 'text/event-stream' } },
  );
}

// Red if the reason is lost in `model_error`: the user is not told that a lower reasoning level helps. The turn client
// is real, only the network is replaced: the library itself turns such an end of the stream into an error.
it('an answer whose whole limit went to reasoning is an error with its own reason and the reported usage', async () => {
  const fetched = vi
    .spyOn(globalThis, 'fetch')
    .mockImplementation(async () => reasoningToTheLimit());
  const ledgerRows: ModelCallRecord[] = [];
  const logger = loggerDouble();
  const client = createModelClient({
    turnClient: createMastraTurnClient(),
    ledger: {
      record: async (call) => {
        ledgerRows.push(call);
        return { callId: 'model-call-1', costUsd: 0 };
      },
    },
    providers: READY_PROVIDERS,
    logger,
    access: ALLOWING_GATE,
    audit: async () => {},
  });

  const result = await client
    .call({
      ownerId: 'owner-1',
      rootId: 'root-1',
      taskId: 'agent-1',
      agentName: 'chat',
      model: 'anthropic/claude-turn',
      instructions: 'You are a chat.',
      messages: [{ role: 'user', content: 'Hi' }],
      tools: [],
      streamsText: false,
      reasoning: 'off',
      payerId: 'owner-1',
      purpose: 'turn',
      verdict: ALLOWED,
      signal: new AbortController().signal,
      logger,
    })
    .finally(() => fetched.mockRestore());

  expect(result).toMatchObject({ kind: 'model_error', reason: 'answer_limit' });
  expect(ledgerRows.map(({ usage }) => usage)).toEqual([
    {
      inputTokens: 12,
      outputTokens: 100,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
    },
  ]);
});

// The system text goes as the caller built it, so a stored start stays the same word for word. An answer the provider ended at the output
// length limit or closed without a finish is marked `cutOff`, any other finish reason is not; the flag is the same for every caller of `call`
// (model step, compaction).
describe('ModelClient sends the system text as it is and marks a cut-off answer', () => {
  it.each<[string, boolean]>([
    ['length', true],
    ['interrupted', true],
    ['stop', false],
  ])('finish reason %s gives cutOff %s', async (finishReason, cutOff) => {
    const sent: string[] = [];
    const logger = loggerDouble();
    const client = createModelClient({
      turnClient: {
        async streamTurn(call) {
          sent.push(call.instructions);
          return {
            finishReason,
            text: 'a text',
            reasoning: [],
            toolCalls: [],
            usage: LEDGER_USAGE,
          };
        },
      },
      ledger: { record: async () => ({ callId: 'model-call-1', costUsd: 0 }) },
      providers: READY_PROVIDERS,
      logger,
      access: ALLOWING_GATE,
      audit: async () => {},
    });

    const result = await client.call({
      ownerId: 'owner-1',
      rootId: 'root-1',
      taskId: 'agent-1',
      agentName: 'chat',
      model: 'anthropic/claude-turn',
      instructions: 'You are a chat.',
      messages: [{ role: 'user', content: 'Hi' }],
      tools: [],
      streamsText: false,
      reasoning: 'off',
      payerId: 'owner-1',
      purpose: 'turn',
      verdict: ALLOWED,
      signal: new AbortController().signal,
      logger,
    });

    expect(result).toMatchObject({ kind: 'answer', cutOff });
    expect(sent).toEqual(['You are a chat.']);
  });
});

// Red if the schema of a built-in tool is not counted: a chat with many built-in tools is then compacted too late.
it('a built-in tool and an MCP tool of the same schema add the same to the size of a request', async () => {
  const name = 'search';
  const description = 'Searches';
  const argsSchema = z.object({ query: z.string() });
  const builtIn = toolDefinitionOf({
    kind: 'own',
    name,
    description,
    inputSchema: argsSchema,
    tool: {
      name,
      description,
      argsSchema,
      mode: 'outside',
      execute: async () => ({ kind: 'done', outcome: 'success', text: '' }),
    },
  });
  const mcp = toolDefinitionOf({
    kind: 'external',
    name,
    description,
    inputSchema: {
      $schema: 'https://json-schema.org/draft/2020-12/schema',
      type: 'object',
      properties: { query: { type: 'string' } },
      required: ['query'],
    },
    mcp: {} as McpTool,
    serverNote: '',
  });
  // A request that fails after its answer began is recorded by the estimate of its size.
  const estimates: number[] = [];
  const logger = loggerDouble();
  for (const tools of [[], [builtIn], [mcp]]) {
    const client = createModelClient({
      turnClient: portDouble([{ parts: ['Go'], failWith: 503 }]),
      ledger: {
        record: async ({ usage }) => {
          estimates.push(usage.inputTokens);
          return { callId: 'model-call-1', costUsd: 0 };
        },
      },
      providers: READY_PROVIDERS,
      logger,
      access: ALLOWING_GATE,
      audit: async () => {},
    });
    await client.call({
      ownerId: 'owner-1',
      rootId: 'root-1',
      taskId: 'agent-1',
      agentName: 'chat',
      model: 'anthropic/claude-turn',
      instructions: 'You are a chat.',
      messages: [{ role: 'user', content: 'Hi' }],
      tools: tools.map((tool) => ({ ...tool, loaded: false })),
      streamsText: false,
      reasoning: 'off',
      payerId: 'owner-1',
      purpose: 'turn',
      verdict: ALLOWED,
      signal: new AbortController().signal,
      logger,
    });
  }

  const [without = 0, withBuiltIn = 0, withMcp = 0] = estimates;
  expect(withBuiltIn).toBe(withMcp);
  // The schema alone is over a hundred bytes, four to a token.
  expect(withBuiltIn - without).toBeGreaterThan(25);
});
