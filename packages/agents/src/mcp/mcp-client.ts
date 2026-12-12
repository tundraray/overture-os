import type { McpServerMode } from '@overture-os/contracts';
import {
  Client,
  StreamableHTTPClientTransport,
  type CallToolResult,
  type ElicitRequestFormParams,
  type ElicitResult,
  type FetchLike,
  type ReadResourceResult,
  type RequestOptions,
  type Tool,
} from '@modelcontextprotocol/client';
import { MCP_APP_MIME_TYPE } from '@overture-os/contracts';
import { Injectable } from '@nestjs/common';
import { type McpFailure, mcpFailureReason } from './mcp-failure';

export const CLIENT_INFO = {
  name: 'overture-os-agents',
  version: '1.0.0',
} as const;

/** The MCP Apps extension every connection declares (chat-forms KD-5): a server may then list tools with a `ui://` widget. */
const UI_EXTENSION = {
  'io.modelcontextprotocol/ui': { mimeTypes: [MCP_APP_MIME_TYPE] },
};

/** The credentials of one call: whose token goes to the server and how a rejected one is handled. */
export interface McpAuth {
  /** Decides what a rejected token means: `auth_required` for a personal account, `unauthorized` for `shared`. */
  readonly mode: McpServerMode;
  /** The current bearer token, read before every request; `undefined` sends none. */
  token(): Promise<string | undefined>;
  /**
   * Called at most once per request, on a 401: makes the next `token()` return a new token, after which the
   * request is retried once. Without it a 401 fails the call.
   */
  onUnauthorized?(): Promise<void>;
}

export interface McpToolRequest {
  readonly name: string;
  readonly arguments: Readonly<Record<string, unknown>>;
}

export interface McpConnectionOptions {
  /** The server address from the registry. */
  readonly url: string;
  readonly auth: McpAuth;
  /** `MCP_CALL_TIMEOUT_MS`: bounds the whole call, the handshake included. */
  readonly timeoutMs: number;
  /** The step's signal. */
  readonly signal?: AbortSignal;
}

export interface McpCallToolOptions extends McpConnectionOptions {
  readonly request: McpToolRequest;
  /** The server may ask the user for data during the call; absent — the client does not declare `elicitation`. */
  readonly elicitation?: McpElicitationHandler;
}

/**
 * Answers the server's `elicitation/create` of one call (chat-forms KD-4): the client declares only the form mode.
 * The time it waits is not counted in `MCP_CALL_TIMEOUT_MS`; `signal` aborts when the call ends for any reason.
 */
export interface McpElicitationHandler {
  /** The longest the handler may wait, ms: the call's request timeout is extended by it. */
  readonly maxWaitMs: number;
  answer(
    params: ElicitRequestFormParams,
    signal: AbortSignal,
  ): Promise<ElicitResult>;
}

/** A request answered by the server, or why it got no answer. */
export type McpAnswer<T> =
  { readonly kind: 'result'; readonly result: T } | McpFailure;

/** A call answered by the server (its `isError` included), or why it got no result. */
export type McpCallResponse = McpAnswer<CallToolResult>;

/** What reading one resource needs: the connection and the resource's address. */
export interface McpReadResourceOptions extends McpConnectionOptions {
  readonly uri: string;
}

/** `fetch` bounded by one deadline for a whole OAuth exchange: a server check, a code exchange or a token refresh. */
export function deadlineFetch(timeoutMs: number): FetchLike {
  const deadline = AbortSignal.timeout(timeoutMs);
  return (url, init) =>
    fetch(url, {
      ...init,
      signal: init?.signal
        ? AbortSignal.any([init.signal, deadline])
        : deadline,
    });
}

/**
 * `MCP_CALL_TIMEOUT_MS` of one call, counted only while no request of the server waits for the user: `pause` stops
 * the count, `resume` goes on with what is left. Its signal aborts with a `TimeoutError`, as `AbortSignal.timeout`.
 */
interface CallBudget {
  readonly signal: AbortSignal;
  pause(): void;
  resume(): void;
  /** Stops the count for good: the call has ended. */
  end(): void;
}

function callBudget(timeoutMs: number): CallBudget {
  const controller = new AbortController();
  let left = timeoutMs;
  let since = Date.now();
  let paused = 0;
  let timer: NodeJS.Timeout | undefined;
  const start = () => {
    since = Date.now();
    timer = setTimeout(
      () =>
        controller.abort(
          new DOMException('The MCP call ran past its time', 'TimeoutError'),
        ),
      left,
    );
  };
  start();
  return {
    signal: controller.signal,
    pause: () => {
      paused += 1;
      if (paused > 1) return;
      clearTimeout(timer);
      left -= Date.now() - since;
    },
    resume: () => {
      paused -= 1;
      if (paused === 0 && !controller.signal.aborted) start();
    },
    end: () => clearTimeout(timer),
  };
}

/**
 * Opens a connection with the caller's credentials, runs `use` on it and closes it whatever happens, so no
 * token and no session outlives the call (KD-3, Invariant 1). One deadline bounds the whole call, the handshake
 * included: `MCP_CALL_TIMEOUT_MS` or the step's signal, whichever comes first. With `elicitation` the client
 * declares the form mode and answers the server's requests through it, the waits not counted in the deadline.
 */
async function withConnection<T>(
  options: McpConnectionOptions,
  use: (client: Client, request: RequestOptions) => Promise<T>,
  elicitation?: McpElicitationHandler,
): Promise<T> {
  const budget = callBudget(options.timeoutMs);
  const ended = new AbortController();
  const signal = AbortSignal.any(
    options.signal === undefined
      ? [budget.signal]
      : [budget.signal, options.signal],
  );
  const request: RequestOptions = {
    timeout: options.timeoutMs + (elicitation?.maxWaitMs ?? 0),
    signal,
  };
  const client = new Client(CLIENT_INFO, {
    capabilities: {
      extensions: UI_EXTENSION,
      ...(elicitation === undefined ? {} : { elicitation: { form: {} } }),
    },
  });
  if (elicitation !== undefined)
    client.setRequestHandler('elicitation/create', async ({ params }) => {
      // Only the form mode is declared, so the SDK refuses a request by address before this handler.
      if (params.mode === 'url')
        throw new Error(
          'an undeclared url-mode elicitation reached the handler',
        );
      budget.pause();
      try {
        return await elicitation.answer(
          params,
          AbortSignal.any([signal, ended.signal]),
        );
      } finally {
        budget.resume();
      }
    });
  const transport = new StreamableHTTPClientTransport(new URL(options.url), {
    authProvider: options.auth,
  });
  try {
    await client.connect(transport, request);
    return await use(client, request);
  } finally {
    ended.abort();
    budget.end();
    await client.close();
  }
}

/**
 * MCP over Streamable HTTP with a connection per call (KD-3): each call creates its client and transport,
 * does `initialize` and its request, and closes the connection. Nothing is kept between calls.
 */
@Injectable()
export class McpClient {
  /** Lists the server's tools as the server listed them; any failure is an exception for the caller to classify. */
  async listTools(options: McpConnectionOptions): Promise<Tool[]> {
    return withConnection(
      options,
      async (client, request) =>
        (await client.listTools(undefined, request)).tools,
    );
  }

  /**
   * Calls a tool. A result, including one with `isError`, is returned as is; a client error comes back as the
   * outcome it maps to (`mcpFailureReason`). An error outside the client's classes is a defect and propagates.
   */
  async callTool(options: McpCallToolOptions): Promise<McpCallResponse> {
    const { name, arguments: args } = options.request;
    return answered(options, () =>
      withConnection(
        options,
        (client, request) =>
          client.callTool({ name, arguments: { ...args } }, request),
        options.elicitation,
      ),
    );
  }

  /** Reads one resource (an MCP App's `ui://` widget, chat-forms KD-5); a client error comes back as with `callTool`. */
  async readResource(
    options: McpReadResourceOptions,
  ): Promise<McpAnswer<ReadResourceResult>> {
    return answered(options, () =>
      withConnection(options, (client, request) =>
        client.readResource({ uri: options.uri }, request),
      ),
    );
  }
}

/** The server's answer, or the outcome a client error maps to (`mcpFailureReason`); any other error propagates. */
async function answered<T>(
  options: McpConnectionOptions,
  send: () => Promise<T>,
): Promise<McpAnswer<T>> {
  try {
    return { kind: 'result', result: await send() };
  } catch (error) {
    return mcpFailureReason(error, options.auth.mode);
  }
}
