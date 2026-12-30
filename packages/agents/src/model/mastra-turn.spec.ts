// The model is called as a stream — text parts reach `onText` in order, the tool
// call and the usage are collected from the stream, a provider error rejects the call. The zod
// argument schema of a built-in tool reaches the provider
// request as the model must see it. Only the provider network (the global `fetch` the AI SDK calls) is
// replaced; the Anthropic adapter, Mastra and the AI SDK are real.
import { z } from 'zod';

import {
  CreateRecordBodySchema,
  type ModelProviderKind,
} from '@overture-os/contracts';

import type { RequestTool } from '../session/history-entries';
import { toolDefinitionOf } from '../tools/tool-registry';

import {
  createMastraTurnClient,
  type AgentTurnCall,
  type AgentTurnGeneration,
  type ToolArgsPart,
} from './mastra-turn';

const SEARCH_LOGS: RequestTool = {
  name: 'mcp__logs__search_logs',
  description: 'Search log lines',
  schema: '{"type":"object","properties":{"query":{"type":"string"}}}',
  loaded: false,
};

/**
 * A Messages API event stream: two text parts, one `tool_use` call of `search_logs` with its arguments
 * in two JSON pieces (none when `toolJson` is null), and the usage — input tokens in `message_start`,
 * output tokens in `message_delta`.
 */
function streamedAnswer(
  toolJson: readonly [string, string] | null = ['{"query":', '"errors"}'],
): Response {
  const withToolCall = toolJson !== null;
  const events: [string, unknown][] = [
    [
      'message_start',
      {
        type: 'message_start',
        message: {
          id: 'msg_probe',
          type: 'message',
          role: 'assistant',
          model: 'claude-probe',
          content: [],
          stop_reason: null,
          stop_sequence: null,
          usage: { input_tokens: 12, output_tokens: 1 },
        },
      },
    ],
    [
      'content_block_start',
      {
        type: 'content_block_start',
        index: 0,
        content_block: { type: 'text', text: '' },
      },
    ],
    [
      'content_block_delta',
      {
        type: 'content_block_delta',
        index: 0,
        delta: { type: 'text_delta', text: 'Looking ' },
      },
    ],
    [
      'content_block_delta',
      {
        type: 'content_block_delta',
        index: 0,
        delta: { type: 'text_delta', text: 'at the logs.' },
      },
    ],
    ['content_block_stop', { type: 'content_block_stop', index: 0 }],
  ];
  const toolUse: [string, unknown][] = [
    [
      'content_block_start',
      {
        type: 'content_block_start',
        index: 1,
        content_block: {
          type: 'tool_use',
          id: 'toolu_probe',
          name: 'mcp__logs__search_logs',
          input: {},
        },
      },
    ],
    [
      'content_block_delta',
      {
        type: 'content_block_delta',
        index: 1,
        delta: { type: 'input_json_delta', partial_json: toolJson?.[0] },
      },
    ],
    [
      'content_block_delta',
      {
        type: 'content_block_delta',
        index: 1,
        delta: { type: 'input_json_delta', partial_json: toolJson?.[1] },
      },
    ],
    ['content_block_stop', { type: 'content_block_stop', index: 1 }],
  ];
  const end: [string, unknown][] = [
    [
      'message_delta',
      {
        type: 'message_delta',
        delta: {
          stop_reason: withToolCall ? 'tool_use' : 'end_turn',
          stop_sequence: null,
        },
        usage: { output_tokens: 9 },
      },
    ],
    ['message_stop', { type: 'message_stop' }],
  ];
  const body = [...events, ...(withToolCall ? toolUse : []), ...end]
    .map(
      ([event, data]) => `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`,
    )
    .join('');
  return new Response(body, {
    headers: { 'content-type': 'text/event-stream' },
  });
}

/** The provider starts a tool call, then ends its stream inside it: with an error, or just closed. */
function cutOnToolCall(ending: 'error' | 'closed'): Response {
  const events: [string, unknown][] = [
    [
      'message_start',
      {
        type: 'message_start',
        message: {
          id: 'msg_probe',
          type: 'message',
          role: 'assistant',
          model: 'claude-probe',
          content: [],
          stop_reason: null,
          stop_sequence: null,
          usage: { input_tokens: 12, output_tokens: 1 },
        },
      },
    ],
    [
      'content_block_start',
      {
        type: 'content_block_start',
        index: 0,
        content_block: {
          type: 'tool_use',
          id: 'toolu_probe',
          name: 'mcp__logs__search_logs',
          input: {},
        },
      },
    ],
    [
      'content_block_delta',
      {
        type: 'content_block_delta',
        index: 0,
        delta: { type: 'input_json_delta', partial_json: '{"query": "err' },
      },
    ],
  ];
  if (ending === 'error')
    events.push([
      'error',
      {
        type: 'error',
        error: { type: 'api_error', message: 'mismatched closing tag' },
      },
    ]);
  return new Response(
    events
      .map(
        ([event, data]) => `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`,
      )
      .join(''),
    { headers: { 'content-type': 'text/event-stream' } },
  );
}

/** An OpenAI-compatible provider closes its stream inside a text. */
function closedOnText(): Response {
  const chunk = {
    id: 'chat_probe',
    choices: [{ index: 0, delta: { content: 'Half of' }, finish_reason: null }],
  };
  return new Response(`data: ${JSON.stringify(chunk)}\n\n`, {
    headers: { 'content-type': 'text/event-stream' },
  });
}

/** The provider is overloaded: a provider error with a status. */
function overloaded(): Response {
  return Response.json(
    {
      type: 'error',
      error: { type: 'overloaded_error', message: 'Overloaded' },
    },
    { status: 503 },
  );
}

interface ProbeRun {
  /** Request bodies the provider double received, parsed. */
  readonly bodies: {
    stream?: boolean;
    tools: { name: string; input_schema: unknown; defer_loading?: boolean }[];
    messages: { role: string; content: Record<string, unknown>[] }[];
  }[];
  /** Raw request bodies, for the wire flag. */
  readonly rawBodies: string[];
  /** Request addresses, for the connection's address. */
  readonly urls: string[];
  readonly parts: string[];
  readonly result: Promise<AgentTurnGeneration>;
}

/** One content block of an answer and the deltas that fill it. */
interface StreamedBlock {
  readonly start: Record<string, unknown>;
  readonly deltas: readonly Record<string, unknown>[];
}

const thinkingBlock: StreamedBlock = {
  start: { type: 'thinking', thinking: '' },
  deltas: [
    { type: 'thinking_delta', thinking: 'check the logs first' },
    { type: 'signature_delta', signature: 'sig-1' },
  ],
};
const textBlock = (text: string): StreamedBlock => ({
  start: { type: 'text', text: '' },
  deltas: [{ type: 'text_delta', text }],
});
const callBlock = (id: string): StreamedBlock => ({
  start: { type: 'tool_use', id, name: SEARCH_LOGS.name, input: {} },
  deltas: [{ type: 'input_json_delta', partial_json: '{"query":"errors"}' }],
});

/** A Messages API event stream of an answer with these content blocks, in order. */
function streamedBlocks(blocks: readonly StreamedBlock[]): Response {
  const events: ({ readonly type: string } & Record<string, unknown>)[] = [
    {
      type: 'message_start',
      message: {
        id: 'msg_probe',
        type: 'message',
        role: 'assistant',
        model: 'claude-probe',
        content: [],
        stop_reason: null,
        stop_sequence: null,
        usage: { input_tokens: 12, output_tokens: 1 },
      },
    },
    ...blocks.flatMap(({ start, deltas }, index) => [
      { type: 'content_block_start', index, content_block: start },
      ...deltas.map((delta) => ({ type: 'content_block_delta', index, delta })),
      { type: 'content_block_stop', index },
    ]),
    {
      type: 'message_delta',
      delta: { stop_reason: 'tool_use', stop_sequence: null },
      usage: { output_tokens: 9 },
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

afterEach(() => {
  vi.restoreAllMocks();
});

/** Runs one streamed turn with the given tools against a provider double answering with `answer`. */
function runTurn(
  tools: readonly RequestTool[],
  answer: () => Response = () => streamedAnswer(),
  conversation: Pick<
    AgentTurnCall,
    'messages' | 'temporaryMessage' | 'takenCallIds'
  > = {
    messages: [{ role: 'user', content: 'Find the errors.' }],
  },
  onToolArgs?: (part: ToolArgsPart) => void,
  kind: ModelProviderKind = 'anthropic',
): ProbeRun {
  const rawBodies: string[] = [];
  const urls: string[] = [];
  const parts: string[] = [];
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    urls.push(input instanceof Request ? input.url : String(input));
    rawBodies.push(String(init?.body as string));
    return answer();
  });
  const client = createMastraTurnClient();
  const result = client.streamTurn(
    {
      purpose: 'agent_turn',
      agentName: 'probe',
      model: 'anthropic/claude-probe',
      connection: {
        name: kind,
        kind,
        baseUrl: 'http://provider.invalid/v1',
        apiKey: 'probe',
        enabled: true,
      },
      instructions: 'You are a probe.',
      ...conversation,
      tools,
      maxOutputTokens: 100,
      reasoning: 'off',
    },
    {
      signal: new AbortController().signal,
      onText: (text) => parts.push(text),
      onToolArgs,
    },
  );
  return {
    get bodies() {
      return rawBodies.map(
        (body) => JSON.parse(body) as ProbeRun['bodies'][number],
      );
    },
    rawBodies,
    urls,
    parts,
    result,
  };
}

describe('createMastraTurnClient streams a turn (KD-3)', () => {
  it('hands the text parts to onText in order and collects the tool call and the usage from the stream', async () => {
    const run = runTurn([SEARCH_LOGS]);
    const generation = await run.result;

    expect(run.rawBodies).toHaveLength(1);
    expect(run.urls).toEqual(['http://provider.invalid/v1/messages']);
    expect(run.rawBodies[0]).toContain('"stream":true');
    expect(run.parts).toEqual(['Looking ', 'at the logs.']);
    expect(generation.text).toBe('Looking at the logs.');
    expect(generation.toolCalls).toEqual([
      {
        toolCallId: 'toolu_probe',
        toolName: 'mcp__logs__search_logs',
        args: { query: 'errors' },
      },
    ]);
    expect(generation.usage).toMatchObject({
      inputTokens: 12,
      outputTokens: 9,
    });
  });

  // The model answer must keep the call so the tool step can refuse it; a call without `args` broke the step's commit.
  it('carries arguments that are not JSON as null, with the text the model wrote', async () => {
    const run = runTurn([SEARCH_LOGS], () =>
      streamedAnswer(['{"query": {"type":"object"', ',"properties":{}}']),
    );
    const generation = await run.result;

    expect(generation.toolCalls).toEqual([
      {
        toolCallId: 'toolu_probe',
        toolName: 'mcp__logs__search_logs',
        args: null,
        unparsedArgs: '{"query": {"type":"object","properties":{}}',
      },
    ]);
  });

  // FR-06, AC-06.1–06.2 (deferred-tools design-agents.md): an MCP tool not yet loaded is absent from the request,
  // and the model's call of it must still reach the tool step instead of failing the turn.
  it('returns a call of a tool the request did not list, with its arguments', async () => {
    const run = runTurn([
      {
        name: 'load_tools',
        description: 'Load tool schemas',
        schema: '{"type":"object","properties":{"names":{"type":"array"}}}',
        loaded: false,
      },
    ]);
    const generation = await run.result;

    expect(run.bodies[0]?.tools.map((tool) => tool.name)).toEqual([
      'deferred_placeholder',
      'load_tools',
    ]);
    expect(generation.toolCalls).toEqual([
      {
        toolCallId: 'toolu_probe',
        toolName: 'mcp__logs__search_logs',
        args: { query: 'errors' },
      },
    ]);
  });

  it('rejects with the provider error', async () => {
    const run = runTurn([SEARCH_LOGS], overloaded);

    await expect(run.result).rejects.toMatchObject({
      name: 'ProviderStreamError',
      usage: null,
      cause: { name: 'AI_APICallError', statusCode: 503 },
    });
    expect(run.rawBodies).toHaveLength(1);
    expect(run.parts).toEqual([]);
  });

  it('answers with the cut tool call when the provider ends its stream with an error inside it', async () => {
    const run = runTurn([SEARCH_LOGS], () => cutOnToolCall('error'));

    await expect(run.result).resolves.toMatchObject({
      finishReason: 'error',
      toolCalls: [
        {
          toolCallId: 'toolu_probe',
          toolName: 'mcp__logs__search_logs',
          args: null,
          unparsedArgs: '{"query": "err',
        },
      ],
      streamError: expect.stringContaining('mismatched closing tag'),
    });
  });

  // Catches: a stream closed without a finish reason taken for a provider's error, which loses the text the user
  // already read, or its half-written tool call dropped without a word to the model.
  it.each<{
    row: string;
    kind: ModelProviderKind;
    answer: () => Response;
    expected: Partial<AgentTurnGeneration>;
  }>([
    {
      row: 'inside a text',
      kind: 'openai_compatible',
      answer: closedOnText,
      expected: { text: 'Half of', toolCalls: [] },
    },
    {
      row: 'inside a tool call',
      kind: 'anthropic',
      answer: () => cutOnToolCall('closed'),
      expected: {
        text: '',
        toolCalls: [
          {
            toolCallId: 'toolu_probe',
            toolName: 'mcp__logs__search_logs',
            args: null,
            unparsedArgs: '{"query": "err',
          },
        ],
      },
    },
  ])(
    'answers with what a stream closed $row carried ($kind)',
    async ({ kind, answer, expected }) => {
      const run = runTurn([SEARCH_LOGS], answer, undefined, undefined, kind);

      await expect(run.result).resolves.toMatchObject({
        finishReason: 'interrupted',
        ...expected,
      });
    },
  );
});

// Two calls under one id leave the second without a result of its own: the agent repeats its step without end.
describe('createMastraTurnClient gives every call an id of its own', () => {
  const call = (id: string, query: string): StreamedBlock => ({
    start: { type: 'tool_use', id, name: SEARCH_LOGS.name, input: {} },
    deltas: [
      { type: 'input_json_delta', partial_json: '{"query":' },
      { type: 'input_json_delta', partial_json: `"${query}"}` },
    ],
  });

  it.each<{
    row: string;
    takenCallIds: string[];
    messages: AgentTurnCall['messages'];
    kept: boolean;
  }>([
    {
      row: 'an id used twice in one answer',
      takenCallIds: [],
      messages: [{ role: 'user', content: 'Find.' }],
      kept: true,
    },
    {
      row: 'an id the conversation holds and no longer sends',
      takenCallIds: ['same'],
      messages: [{ role: 'user', content: 'Find.' }],
      kept: false,
    },
    {
      row: 'an id of a call the request sends, as a fork sends its parent’s',
      takenCallIds: [],
      messages: [
        {
          role: 'assistant',
          content: '',
          toolCalls: [
            { toolCallId: 'same', toolName: SEARCH_LOGS.name, args: {} },
          ],
        },
        {
          role: 'tool',
          results: [
            { toolCallId: 'same', toolName: SEARCH_LOGS.name, output: 'none' },
          ],
        },
      ],
      kept: false,
    },
  ])('$row', async ({ takenCallIds, messages, kept }) => {
    const streamed = new Map<string, string>();
    const { toolCalls } = await runTurn(
      [SEARCH_LOGS],
      () => streamedBlocks([call('same', 'errors'), call('same', 'orders')]),
      { messages, takenCallIds },
      ({ callId, text }) =>
        streamed.set(callId, (streamed.get(callId) ?? '') + text),
    ).result;

    const ids = toolCalls.map(({ toolCallId }) => toolCallId);
    expect(new Set(ids).size).toBe(2);
    expect(ids[0] === 'same').toBe(kept);
    expect(ids[1]).not.toBe('same');
    expect(toolCalls.map(({ args }) => args)).toEqual([
      { query: 'errors' },
      { query: 'orders' },
    ]);
    // The feed shows the arguments under the ids the history keeps.
    expect([...streamed]).toEqual([
      [ids[0], '{"query":"errors"}'],
      [ids[1], '{"query":"orders"}'],
    ]);
  });
});

describe('createMastraTurnClient tool schemas on the wire (KD-6)', () => {
  // A record's name once carried two patterns, which reached the model as an empty object instead of a string.
  it('a zod schema of a built-in tool reaches the provider as a JSON Schema object', async () => {
    const argsSchema = z.object({
      agentId: z.string(),
      name: CreateRecordBodySchema.options[0].shape.name,
    });
    const run = runTurn(
      [
        {
          ...toolDefinitionOf({
            kind: 'runtime',
            name: 'stop_agent',
            description: 'Stop a child agent',
            inputSchema: argsSchema,
            tool: {
              name: 'stop_agent',
              description: 'Stop a child agent',
              argsSchema,
              mode: 'outside',
              execute: async () => ({
                kind: 'done',
                outcome: 'success',
                text: '',
              }),
            },
          }),
          loaded: false,
        },
      ],
      () => streamedAnswer(null),
    );
    await run.result;

    const request = run.bodies[0];
    expect(request?.tools[1]?.name).toBe('stop_agent');
    expect(request?.tools[1]?.input_schema).toMatchObject({
      type: 'object',
      properties: { agentId: { type: 'string' }, name: { type: 'string' } },
      required: ['agentId', 'name'],
    });
  });
});

// A mark on the temporary message would never be found again: the next request has other content in its place, and the
// provider would write the whole history to its cache on every step.
describe('createMastraTurnClient caches the history, not the temporary message after it', () => {
  const question = { role: 'user', content: 'Find the errors.' } as const;
  const search = {
    toolCallId: 'toolu_1',
    toolName: SEARCH_LOGS.name,
  };

  it.each<[string, AgentTurnCall['messages'], string[]]>([
    ['a user message', [question], ['text: Find the errors.']],
    [
      'tool results',
      [
        question,
        {
          role: 'assistant',
          content: '',
          toolCalls: [{ ...search, args: { query: 'errors' } }],
        },
        { role: 'tool', results: [{ ...search, output: 'two errors' }] },
      ],
      ['tool_use', 'tool_result'],
    ],
  ])(
    'a history that ends with %s carries the mark at its end',
    async (_, messages, marked) => {
      const run = runTurn([SEARCH_LOGS], () => streamedAnswer(null), {
        messages,
        temporaryMessage: 'Write a summary.',
      });
      await run.result;

      const blocks = (run.bodies[0]?.messages ?? []).flatMap(
        (message) => message.content,
      );
      expect(blocks.at(-1)).toEqual({
        type: 'text',
        text: 'Write a summary.',
      });
      expect(
        blocks
          .filter((block) => block.cache_control !== undefined)
          .map((block) =>
            block.type === 'text' ? `text: ${String(block.text)}` : block.type,
          ),
      ).toEqual(marked);
    },
  );
});

// Parts put back in another order break the signature of the reasoning and show the model an answer it did not write.
describe('createMastraTurnClient keeps the order of the parts of an answer', () => {
  it('an answer whose parts alternate goes back in the order the model wrote it', async () => {
    const answered = await runTurn([SEARCH_LOGS], () =>
      streamedBlocks([
        thinkingBlock,
        callBlock('toolu_1'),
        textBlock('Now the orders.'),
        callBlock('toolu_2'),
      ]),
    ).result;

    expect(answered.parts).toEqual([
      { kind: 'reasoning' },
      { kind: 'tool_call' },
      { kind: 'text', length: 15 },
      { kind: 'tool_call' },
    ]);

    const next = runTurn([SEARCH_LOGS], () => streamedAnswer(null), {
      messages: [
        { role: 'user', content: 'Find the errors.' },
        {
          role: 'assistant',
          content: answered.text,
          toolCalls: answered.toolCalls,
          reasoning: answered.reasoning,
          parts: answered.parts,
        },
        {
          role: 'tool',
          results: answered.toolCalls.map(({ toolCallId, toolName }) => ({
            toolCallId,
            toolName,
            output: 'two errors',
          })),
        },
      ],
    });
    await next.result;

    expect(
      (next.bodies.at(-1)?.messages ?? [])
        .filter((message) => message.role === 'assistant')
        .flatMap((message) => message.content)
        .map((block) => [
          block.type,
          block.signature ?? block.text ?? block.id,
        ]),
    ).toEqual([
      ['thinking', 'sig-1'],
      ['tool_use', 'toolu_1'],
      ['text', 'Now the orders.'],
      ['tool_use', 'toolu_2'],
    ]);
  });

  // The provider refuses a text of spaces, and with it every later request of the conversation.
  it('an answer of spaces alone is not sent back', async () => {
    const run = runTurn([SEARCH_LOGS], () => streamedAnswer(null), {
      messages: [
        { role: 'user', content: 'Find the errors.' },
        { role: 'assistant', content: ' \n ', toolCalls: [] },
        { role: 'user', content: 'Go on.' },
      ],
    });
    await run.result;

    expect(run.bodies[0]?.messages.map(({ role }) => role)).toEqual(['user']);
  });

  it('an answer in the usual order names none', async () => {
    const answered = await runTurn([SEARCH_LOGS], () =>
      streamedBlocks([
        thinkingBlock,
        textBlock('Looking.'),
        callBlock('toolu_1'),
        callBlock('toolu_2'),
      ]),
    ).result;

    expect(answered.reasoning).toHaveLength(1);
    expect(answered.toolCalls).toHaveLength(2);
    expect(answered.parts).toBeUndefined();
  });
});

// The library turns an unknown part of a result into text and drops a tool option it does not know: either way the
// provider would never open the tool, and nothing else would fail.
it('sends a loaded tool deferred and its result as references alone, the text after all results', async () => {
  const call = (toolCallId: string) => ({
    toolCallId,
    toolName: 'load_tools',
    args: {},
  });
  const loadTools: RequestTool = {
    name: 'load_tools',
    description: 'Load tools',
    schema: '{"type":"object"}',
    loaded: false,
  };
  const run = runTurn(
    [loadTools, { ...SEARCH_LOGS, loaded: true }],
    () => streamedAnswer(null),
    {
      messages: [
        { role: 'user', content: 'Find the errors.' },
        {
          role: 'assistant',
          content: '',
          toolCalls: [call('toolu_1'), call('toolu_2')],
        },
        {
          role: 'tool',
          results: [
            {
              toolCallId: 'toolu_1',
              toolName: 'load_tools',
              output: 'Loaded.',
              references: [SEARCH_LOGS.name],
            },
            {
              toolCallId: 'toolu_2',
              toolName: 'load_tools',
              output: 'Nothing found.',
            },
          ],
        },
        { role: 'user', content: 'The text of the first result' },
      ],
    },
  );
  await run.result;

  const [body] = run.bodies;
  // The first entry is deferred before anything is loaded: without it the first load would rewrite the cached history.
  expect(body?.tools).toEqual([
    expect.objectContaining({
      name: 'deferred_placeholder',
      defer_loading: true,
    }),
    expect.not.objectContaining({ defer_loading: true }),
    expect.objectContaining({ name: SEARCH_LOGS.name, defer_loading: true }),
  ]);
  // The provider refuses a deferred tool with a cache mark.
  expect(body?.tools[0]).not.toHaveProperty('cache_control');
  expect(body?.tools[2]).not.toHaveProperty('cache_control');
  const last = body?.messages.at(-1);
  expect(last?.role).toBe('user');
  expect(last?.content).toEqual([
    {
      type: 'tool_result',
      tool_use_id: 'toolu_1',
      content: [{ type: 'tool_reference', tool_name: SEARCH_LOGS.name }],
    },
    expect.objectContaining({ type: 'tool_result', tool_use_id: 'toolu_2' }),
    {
      type: 'text',
      text: 'The text of the first result',
      cache_control: { type: 'ephemeral' },
    },
  ]);
});
