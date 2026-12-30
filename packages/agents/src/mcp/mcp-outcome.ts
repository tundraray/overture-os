import type { CallToolResult } from '@modelcontextprotocol/client';

import type { ToolOutcome, ToolSource } from '@overture-os/contracts';

import type { McpCallResponse } from './mcp-client';
import type { McpFailureReason } from './mcp-failure';
import type { SignInOutcome } from './mcp-sign-in';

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

/**
 * Why a call that needed the owner's sign-in ended without one: a request to sign in that brought no account
 * (`SignInOutcome`), or `already_asked` — an earlier call of the step to the server ended so and the user is not asked
 * again; `rejected_again` — the server refused the call sent after the sign-in too; `nobody_attends` — nobody can
 * answer in this run; `from_script` — a script's call, which asks nobody; `ask_to_connect` — the agent does not wait
 * inside the call and asks itself.
 */
export type AuthRequiredReason =
  | Exclude<SignInOutcome, 'signed_in' | 'aborted'>
  | 'already_asked'
  | 'rejected_again'
  | 'nobody_attends'
  | 'from_script'
  | 'ask_to_connect';

/** How an MCP call ended for good: the server's response, or no sign-in and why. */
export type McpCallEnd =
  | Exclude<McpCallResponse, { readonly kind: 'auth_required' }>
  | { readonly kind: 'auth_required'; readonly reason: AuthRequiredReason };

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
    .replaceAll(/\p{Cc}/gu, ' ')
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

/** Why there was no sign-in and what to do about it, as the model reads it after the common part of the text. */
const AUTH_REQUIRED_TEXTS: Readonly<Record<AuthRequiredReason, string>> = {
  declined:
    'The user refused to sign in. Do not ask them again, not with connect_server either, until they bring it up themselves.',
  no_answer:
    'No sign-in came in time. Tell the user they need to sign in to this server, and do not ask them to connect it again right away.',
  already_asked:
    'An earlier call of this step already ended without a sign-in, so the user is not asked anew. Do not ask them again.',
  no_access:
    'The user has no access to this tool or server, and connecting the server does not change that.',
  rejected_again:
    'The server refused the call even after the user signed in. Tell the user so, and do not ask them to sign in again.',
  nobody_attends:
    'The server needs a personal sign-in, and nobody can sign in during this run.',
  from_script:
    'The server needs the user to sign in. If the task needs it, you may ask the user to connect it with connect_server.',
  ask_to_connect:
    'The server needs the user to sign in. Ask the user to connect it with connect_server, then make the call again.',
};

/** What the model reads when the call ended for want of the owner's sign-in. */
function authRequiredText(server: string, reason: AuthRequiredReason): string {
  const goOn = reason === 'ask_to_connect' ? '' : `Go on without ${server}. `;
  return `The call to ${server} was not carried out. ${goOn}${AUTH_REQUIRED_TEXTS[reason]}`;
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
 * Turns the end of an MCP call into exactly one outcome of the call. The outcome is judged on the whole answer; the
 * text is built from `shown` — a direct call's answer without its links and images (`answerParts`), the whole answer
 * for a script's call.
 */
export function toOutcome(
  response: McpCallEnd,
  target: OutcomeTarget,
  shown?: CallToolResult,
): McpOutcomeResult {
  if (response.kind === 'auth_required') {
    return {
      outcome: 'auth_required',
      text: authRequiredText(target.server, response.reason),
    };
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
