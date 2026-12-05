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

/** What the model reads of `connect_server` above its server lines (personal-token KD-2). */
const CONNECT_RULE = [
  "Ask the employee to connect their own account on a server, when the work needs that server's tools and the server is not connected yet.",
  'The employee sees a card in the conversation and connects the server there, or declines.',
  'Servers you may ask to connect:',
].join('\n');

/** A server line: its name, its address and the administrator's note when there is one. */
function serverLine({ server, url, note }: ConnectableServer): string {
  const line = descriptionLine(note);
  return line === ''
    ? `- ${server} — ${url}`
    : `- ${server} — ${url} — ${line}`;
}

function connectedText(server: string): string {
  return `Server ${server} is connected. Its tools are in the load_tools catalogue from your next step on.`;
}

function unattendedText(server: string): string {
  return `Nobody can connect a server in this run. Work without ${server}.`;
}

function noAccessText(server: string): string {
  return `Server ${server} cannot be connected: it is not available to the employee.`;
}

/**
 * `connect_server` of one step (personal-token KD-2, KD-3): its description names the servers the owner may connect,
 * its argument is one of their names. Before the card the server is checked again (`McpAccounts.connectCard`): a
 * server that is off, shared or not allowed to him is refused `no_access` and nobody is asked. The card is of the kind
 * `agents.connect` with the server's name, address and mode; the token never passes through the tool. After the
 * employee's decision the server is connected; without a decision — a training tree — nobody could answer, and the
 * call is refused `unattended` without touching the account. Built only with at least one server.
 */
export function createConnectServerTool(deps: {
  readonly connectable: readonly [ConnectableServer, ...ConnectableServer[]];
  readonly accounts: Pick<McpAccounts, 'connectCard'>;
  readonly logger: Logger;
}): OutsideAgentTool<{ server: string }> {
  const logger = deps.logger.child({ service: 'agents.connect' });
  const names = deps.connectable.map(({ server }) => server);
  return {
    name: CONNECT_SERVER_TOOL,
    readOnly: true,
    description: [CONNECT_RULE, ...deps.connectable.map(serverLine)].join('\n'),
    argsSchema: z.object({
      server: z
        .enum(names as [string, ...string[]])
        .describe('The name of the server to connect, as the list names it'),
    }),
    mode: 'outside',
    confirmation: {
      kind: AGENTS_CONNECT_CONFIRMATION,
      content: (args) => ({ server: args.server }),
      async review(args, caller) {
        const card = await deps.accounts.connectCard(
          caller.ownerId,
          args.server,
        );
        logger.info('connection card reviewed', {
          agentId: caller.agentId,
          rootId: caller.rootId,
          ownerId: caller.ownerId,
          server: args.server,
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
      // Only a decision of the employee hands the tool `answers` (`null` without questions): its absence is a run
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
