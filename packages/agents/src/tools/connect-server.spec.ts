import { createLogger } from '@overture-os/common';
import {
  AGENTS_CONNECT_CONFIRMATION,
  AGENTS_QUESTION_CONFIRMATION,
  type McpPersonalMode,
} from '@overture-os/contracts';

import {
  type ConnectDecision,
  connectMismatch,
  createConnectServerTool,
} from './connect-server';
import type { OutsideToolInput, ToolCaller } from './tool';

const SILENT = createLogger({ sinks: [], secrets: [], minLevel: 'error' });

// personal-token DC-3: a connection card takes `approve: false` always and `approve: true` only with a token on a
// `token` server; a token on an `oauth` card or a card of another kind is refused.
// Catches: an approval without a token, or a token on a card that takes none, passing.
describe('which decisions a card takes', () => {
  const connect = (mode: McpPersonalMode) => ({
    kind: AGENTS_CONNECT_CONFIRMATION,
    mode,
  });
  const question = { kind: AGENTS_QUESTION_CONFIRMATION, mode: null };

  it.each<
    [
      string,
      { kind: string; mode: McpPersonalMode | null },
      ConnectDecision,
      boolean,
    ]
  >([
    [
      'a token card approved with a token',
      connect('token'),
      { approve: true, withToken: true },
      true,
    ],
    [
      'a token card approved without a token',
      connect('token'),
      { approve: true, withToken: false },
      false,
    ],
    [
      'a token card declined',
      connect('token'),
      { approve: false, withToken: false },
      true,
    ],
    [
      'an oauth card with a token',
      connect('oauth'),
      { approve: true, withToken: true },
      false,
    ],
    [
      'an oauth card approved without a token',
      connect('oauth'),
      { approve: true, withToken: false },
      false,
    ],
    [
      'an oauth card declined',
      connect('oauth'),
      { approve: false, withToken: false },
      true,
    ],
    [
      'a token on a question card',
      question,
      { approve: true, withToken: true },
      false,
    ],
    [
      'a question card without a token',
      question,
      { approve: true, withToken: false },
      true,
    ],
  ])('%s', (_, card, decision, taken) => {
    expect(connectMismatch(card, decision) === null).toBe(taken);
  });
});

// personal-token AC-42.7, UC-E2: where nobody decided — a training tree — the call is refused `unattended` and
// says the server stays unconnected.
// Catches: a call without a decision reported as connected.
it('connect_server without a decision is refused unattended', async () => {
  const tool = createConnectServerTool({
    connectable: [
      { server: 'tracker', url: 'https://tracker.test/mcp', note: '' },
    ],
    accounts: { connectCard: async () => undefined },
    logger: SILENT,
  });

  const result = await tool.execute({
    args: { server: 'tracker' },
    caller: { agentId: 'a', ownerId: 'o', rootId: 'r' } as ToolCaller,
    callId: 'call-1',
  } as OutsideToolInput<{ server: string }>);

  expect(result).toEqual({
    kind: 'refused',
    reason: 'unattended',
    text: 'Nobody can connect a server in this run. Work without tracker.',
  });
});
