import type { Logger } from '@overture-os/common';
import {
  AGENTS_CONNECT_CONFIRMATION,
  CONNECT_SERVER_TOOL,
  McpServerModeSchema,
  type McpPersonalMode,
  ToolRefusalReasonSchema,
} from '@overture-os/contracts';
import { z } from 'zod';

import type { McpAccounts } from '../mcp/mcp-accounts';
import { descriptionLine } from '../start/chat-listing';
import type { OutsideAgentTool } from './tool';
import type { ConnectableServer } from './tool-registry';

const DESCRIPTION = [
  "Ask the user to connect their own account on a server, when the work needs that server's tools and the server is not connected yet.",
  'The user sees a card in the conversation and connects the server there, or declines.',
  'The platform lists the servers you may ask to connect; name only a server of that list, and without the list there is none.',
].join('\n');

/** A server line: its name, its address and the administrator's note when there is one. */
export function serverLine({ server, url, note }: ConnectableServer): string {
  const line = descriptionLine(note);
  return line === ''
    ? `- ${server} — ${url}`
    : `- ${server} — ${url} — ${line}`;
}

function connectedText(server: string): string {
  return `Server ${server} is connected. From your next step on its tools are among the tools you may load with load_tools.`;
}

function unattendedText(server: string): string {
  return `Nobody can connect a server in this run. Work without ${server}.`;
}

function noAccessText(server: string): string {
  return `Server ${server} cannot be connected: it is not among the servers you may ask to connect.`;
}

/**
 * `connect_server`: its argument is the name of a server of the list the state of the conversation gives
 * (`ToolCaller.connectable`). Any other server — not declared by the agent, connected already, unknown, off, shared or
 * not allowed to the owner — is refused `no_access` before a card and nobody is asked. The card is of the kind
 * `agents.connect` with the server's name, address and mode; the token never passes through the tool. After the
 * user's decision the server is connected; without a decision — a training tree — nobody could answer, and the
 * call is refused `unattended` without touching the account.
 */
export function createConnectServerTool(deps: {
  readonly accounts: Pick<McpAccounts, 'connectCard'>;
  readonly logger: Logger;
}): OutsideAgentTool<{ server: string }> {
  const logger = deps.logger.child({ service: 'agents.connect' });
  return {
    name: CONNECT_SERVER_TOOL,
    readOnly: true,
    description: DESCRIPTION,
    argsSchema: z.object({
      server: z
        .string()
        .min(1)
        .describe(
          'The name of the server to connect, as the list of servers you may ask to connect gives it',
        ),
    }),
    mode: 'outside',
    confirmation: {
      kind: AGENTS_CONNECT_CONFIRMATION,
      content: (args) => ({ server: args.server }),
      async review(args, caller) {
        const listed = caller.connectable.some(
          ({ server }) => server === args.server,
        );
        const card = listed
          ? await deps.accounts.connectCard(caller.ownerId, args.server)
          : undefined;
        logger.info('connection card reviewed', {
          agentId: caller.agentId,
          rootId: caller.rootId,
          ownerId: caller.ownerId,
          server: args.server,
          listed,
          outcome: card === undefined ? 'no_access' : 'card',
          mode: card?.mode,
        });
        return card === undefined
          ? {
              kind: 'refused',
              reason: ToolRefusalReasonSchema.enum.no_access,
              text: noAccessText(args.server),
            }
          : { kind: 'card', content: card };
      },
      editableArgs: false,
    },
    async execute({ args, caller, callId, answers }) {
      // Only a decision of the user hands the tool `answers` (`null` without questions): its absence is a run
      // that asked nobody (agent-guidance KD-1), whatever `confirmed` holds.
      const decided = answers !== undefined;
      logger.info('connection closed', {
        agentId: caller.agentId,
        rootId: caller.rootId,
        ownerId: caller.ownerId,
        callId,
        server: args.server,
        outcome: decided ? 'connected' : 'unattended',
      });
      return decided
        ? { kind: 'done', outcome: 'success', text: connectedText(args.server) }
        : {
            kind: 'refused',
            reason: ToolRefusalReasonSchema.enum.unattended,
            text: unattendedText(args.server),
          };
    },
  };
}

/** What a decision on a card brings: whether it approves, and whether it carries a token. */
export interface ConnectDecision {
  readonly approve: boolean;
  readonly withToken: boolean;
}

/**
 * Why a decision does not fit its card (personal-token DC-3), `null` when it does: a token goes only on an
 * `agents.connect` card of a `token` server, and such a card is approved only with a token; `approve: false` is always
 * taken. `mode` is the card's server mode, `null` for a card of another kind.
 */
export function connectMismatch(
  card: { readonly kind: string; readonly mode: McpPersonalMode | null },
  decision: ConnectDecision,
): string | null {
  if (card.kind !== AGENTS_CONNECT_CONFIRMATION)
    return decision.withToken ? `token on a ${card.kind} card` : null;
  if (decision.withToken && card.mode !== McpServerModeSchema.enum.token)
    return 'token on a card of an oauth server';
  if (decision.approve && !decision.withToken) return 'approve without a token';
  return null;
}
