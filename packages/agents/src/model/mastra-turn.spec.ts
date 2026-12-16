// KD-3 (design-chat.md): the model is called as a stream — text parts reach `onText` in order, the tool
// call and the usage are collected from the stream, a provider error rejects the call. KD-6
// (design-agents.md, Risks, MCP schemas in JSON Schema): the argument schema of a tool reaches the provider
// request as the model must see it. Only the provider network (the global `fetch` the AI SDK calls) is
// replaced; the Anthropic adapter, Mastra and the AI SDK are real.
import { CreateRecordBodySchema } from '@overture-os/contracts';
import { z } from 'zod';
import {
  type AgentToolDefinition,
  type AgentTurnGeneration,
  createMastraTurnClient,
} from './mastra-turn';

/** An MCP tool schema in the shape the fixture servers list: description, enum, array, nested object. */
const MCP_INPUT_SCHEMA = {
  type: 'object',
  properties: {
    query: {
      type: 'string',
      description: 'Full-text query over the log lines',
    },
    level: { type: 'string', enum: ['debug', 'info', 'warn', 'error'] },
    services: { type: 'array', items: { type: 'string' } },
    window: {
      type: 'object',
      properties: {
        from: { type: 'string', description: 'ISO-8601 start' },
        to: { type: 'string', description: 'ISO-8601 end' },
      },
      required: ['from', 'to'],
      additionalProperties: false,
    },
  },
  required: ['query'],
  additionalProperties: false,
} as const;

const SEARCH_LOGS: AgentToolDefinition = {
  name: 'mcp__logs__search_logs',
  description: 'Search log lines',
  inputSchema: MCP_INPUT_SCHEMA,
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

/** The provider starts a tool call, then ends its stream with an error inside it. */
function cutOnToolCall(): Response {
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
    [
      'error',
      {
        type: 'error',
        error: { type: 'api_error', message: 'mismatched closing tag' },
      },
    ],
  ];
  return new Response(
    events
      .map(
        ([event, data]) => `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`,
      )
      .join(''),
    { headers: { 'content-type': 'text/event-stream' } },
  );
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
    tools: { name: string; input_schema: unknown }[];
  }[];
  /** Raw request bodies, for the wire flag. */
  readonly rawBodies: string[];
  /** Request addresses, for the connection's address. */
  readonly urls: string[];
  readonly parts: string[];
  readonly result: Promise<AgentTurnGeneration>;
}

afterEach(() => {
  vi.restoreAllMocks();
});

/** Runs one streamed turn with the given tools against a provider double answering with `answer`. */
function runTurn(
  tools: readonly AgentToolDefinition[],
  answer: () => Response = () => streamedAnswer(),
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
        name: 'anthropic',
        kind: 'anthropic',
        baseUrl: 'http://provider.invalid/v1',
        apiKey: 'probe',
        enabled: true,
      },
      instructions: 'You are a probe.',
      messages: [{ role: 'user', content: 'Find the errors.' }],
      tools,
      maxOutputTokens: 100,
      reasoning: 'off',
    },
    {
      signal: new AbortController().signal,
      onText: (text) => parts.push(text),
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
        inputSchema: z.object({ names: z.array(z.string()) }),
      },
    ]);
    const generation = await run.result;

    expect(run.bodies[0]?.tools.map((tool) => tool.name)).toEqual([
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
    const run = runTurn([SEARCH_LOGS], cutOnToolCall);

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
});

describe('createMastraTurnClient tool schemas on the wire (KD-6)', () => {
  it('an MCP JSON Schema reaches the provider request unchanged', async () => {
    const run = runTurn([SEARCH_LOGS]);
    await run.result;

    // Mastra passes a JSON Schema through as a clone and only adds the draft-07 `$schema` marker it puts
    // on every tool schema, zod ones too; every keyword of the server's schema arrives as listed.
    const request = run.bodies[0];
    expect(request?.tools[0]?.name).toBe('mcp__logs__search_logs');
    expect(request?.tools[0]?.input_schema).toEqual({
      $schema: 'http://json-schema.org/draft-07/schema#',
      ...MCP_INPUT_SCHEMA,
    });
  });

  // A record's name once carried two patterns, which reached the model as an empty object instead of a string.
  it('a zod schema of a built-in tool reaches the provider as a JSON Schema object', async () => {
    const run = runTurn(
      [
        {
          name: 'stop_agent',
          description: 'Stop a child agent',
          inputSchema: z.object({
            agentId: z.string(),
            name: CreateRecordBodySchema.options[0].shape.name,
          }),
        },
      ],
      () => streamedAnswer(null),
    );
    await run.result;

    const request = run.bodies[0];
    expect(request?.tools[0]?.name).toBe('stop_agent');
    expect(request?.tools[0]?.input_schema).toMatchObject({
      type: 'object',
      properties: { agentId: { type: 'string' }, name: { type: 'string' } },
      required: ['agentId', 'name'],
    });
  });
});
