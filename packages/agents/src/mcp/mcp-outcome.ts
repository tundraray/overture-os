import type { ToolOutcome, ToolSource } from '@overture-os/contracts';
import type { CallToolResult } from '@modelcontextprotocol/client';
import type { McpCallResponse } from './mcp-client';
import type { McpFailureReason } from './mcp-failure';

/**
 * The outcomes an MCP call can have: those of a response, and `recorded` of a call never sent; refusals,
 * rejections and interruptions are decided elsewhere.
 */
export type McpOutcome = Extract<
  ToolOutcome,
  | 'success'
  | 'empty'
  | 'tool_error'
  | 'transport_failure'
  | 'unknown'
  | 'auth_required'
  | 'recorded'
>;

export interface McpOutcomeResult {
  readonly outcome: McpOutcome;
  /**
   * The whole result text of the server, or the platform's own text of `auth_required`, `transport_failure`
   * and `unknown`.
   */
  readonly text: string;
  /** Why the call got no answer; only with `transport_failure` and `unknown`. */
  readonly reason?: McpFailureReason;
}

/** The called tool as `toOutcome` needs it: its server and whether it only reads (`readOnlyHint`). */
export interface OutcomeTarget {
  readonly server: string;
  readonly readOnly: boolean;
}

/** Failures after which the request may have reached the server and run (KD-4). */
const MAYBE_EXECUTED: ReadonlySet<McpFailureReason> = new Set([
  'timeout',
  'connection_lost',
  'protocol_error',
]);

/** Each failure reason as the model reads it. */
const FAILURE_TEXTS: Readonly<Record<McpFailureReason, string>> = {
  timeout: 'the server did not answer in time (timeout)',
  connection_lost: 'the connection to the server was lost',
  protocol_error: 'the server answered outside the MCP protocol',
  unauthorized: "the server rejected the platform's credentials",
  client_error: 'the MCP client failed to make the call',
};

/** The whole text of a result: its blocks, a text block as is and any other as JSON; without blocks its structured content. */
export function answerText(result: CallToolResult): string {
  if (result.content.length === 0) {
    return result.structuredContent === undefined
      ? ''
      : JSON.stringify(result.structuredContent);
  }
  return result.content
    .map((block) =>
      block.type === 'text' ? block.text : JSON.stringify(block),
    )
    .join('\n');
}

/** The most characters a link's title or address keeps: a server cannot fill the model's source list with one link. */
const LINK_FIELD_MAX_CHARS = 2000;

/**
 * A link's title or address as one line the model reads in its source list: secrets masked first, so a cut never
 * splits a secret, then each control character (a line break too) a space, so a server cannot forge another
 * `[n] …` line, then cut to `LINK_FIELD_MAX_CHARS`.
 */
function linkField(
  text: string,
  maskSecrets: (text: string) => string,
): string {
  return maskSecrets(text)
    .replace(/\p{Cc}/gu, ' ')
    .slice(0, LINK_FIELD_MAX_CHARS);
}

/** A link of a direct call's answer before the tools step numbers it (chat-elements KD-1). */
export type McpLink = Omit<ToolSource, 'number'>;

/** An image of a direct call's answer: its bytes and the type the server named, until the step's commit saves it (chat-elements KD-3). */
export interface McpImage {
  readonly bytes: Buffer;
  readonly declaredType: string;
}

/** A direct call's answer in its parts (chat-elements KD-1, KD-3). */
interface AnswerParts {
  /** The result without its `resource_link` and `image` blocks: the text and the full result are built from it (Invariant 3). */
  readonly shown: CallToolResult;
  /** Each link's title (its name without one) and address, secrets masked. */
  readonly links: readonly McpLink[];
  /** Each image's decoded bytes with the type the server named. */
  readonly images: readonly McpImage[];
}

/** A direct call's answer with its links and images apart; a script's call reads the whole answer instead (KD-3). */
export function answerParts(
  result: CallToolResult,
  maskSecrets: (text: string) => string,
): AnswerParts {
  return {
    shown: {
      ...result,
      content: result.content.filter(
        (block) => block.type !== 'resource_link' && block.type !== 'image',
      ),
    },
    images: result.content.flatMap((block) =>
      block.type === 'image'
        ? [
            {
              bytes: Buffer.from(block.data, 'base64'),
              declaredType: block.mimeType,
            },
          ]
        : [],
    ),
    links: result.content.flatMap((block) =>
      block.type === 'resource_link'
        ? [
            {
              title: linkField(block.title ?? block.name, maskSecrets),
              url: linkField(block.uri, maskSecrets),
            },
          ]
        : [],
    ),
  };
}

function isEmpty(result: CallToolResult): boolean {
  return result.content.length === 0 && result.structuredContent === undefined;
}

/** What the model reads when the owner has no usable account on the server (KD-5). */
function authRequiredText(server: string): string {
  return `Access to ${server} is not connected, or the server rejected it. The user connects it on the page My access, or you ask them to with connect_server.`;
}

/**
 * A call with no answer (agent-harness design-core.md KD-4): a changing call whose request may have run is
 * `unknown`, with a text that forbids repeating it unchecked; any other is `transport_failure`. Both name the reason.
 */
function failureOutcome(
  reason: McpFailureReason,
  target: OutcomeTarget,
): McpOutcomeResult {
  const why = FAILURE_TEXTS[reason];
  if (!target.readOnly && MAYBE_EXECUTED.has(reason)) {
    return {
      outcome: 'unknown',
      text:
        `The call to ${target.server} got no answer: ${why}. The action may have been carried out. ` +
        'Do not repeat it before checking whether it was.',
      reason,
    };
  }
  return {
    outcome: 'transport_failure',
    text: `The call to ${target.server} failed: ${why}.`,
    reason,
  };
}

/**
 * Turns an MCP response into exactly one outcome of the call (design-agents.md, Flow 1, Failure handling;
 * design-mcp-connect.md KD-5 for `auth_required`; agent-harness design-core.md KD-4 for `unknown`). The outcome is
 * judged on the whole answer; the text is built from `shown` — a direct call's answer without its links and images
 * (`answerParts`), the whole answer for a script's call.
 */
export function toOutcome(
  response: McpCallResponse,
  target: OutcomeTarget,
  shown?: CallToolResult,
): McpOutcomeResult {
  if (response.kind === 'auth_required') {
    return { outcome: 'auth_required', text: authRequiredText(target.server) };
  }
  if (response.kind === 'failure') {
    return failureOutcome(response.reason, target);
  }
  const { result } = response;
  if (isEmpty(result) && result.isError !== true) {
    return { outcome: 'empty', text: '' };
  }
  return {
    outcome: result.isError === true ? 'tool_error' : 'success',
    text: answerText(shown ?? result),
  };
}

/**
 * The value a script gets for an MCP result (design-code-execution.md, script API):
 * `structuredContent` when present, else the text parsed as JSON, else the text itself.
 */
export function scriptValueOf(result: CallToolResult): unknown {
  if (result.structuredContent !== undefined) {
    return result.structuredContent;
  }
  const text = answerText(result);
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return text;
  }
}
