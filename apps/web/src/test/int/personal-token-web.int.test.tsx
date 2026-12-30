// enterprise-access / personal-token Integration Test - Design Doc: docs/features/enterprise-access/design-personal-token.md (web part: KD-1,
//   KD-3, KD-14; Test Strategy, «Веб»); UXRD MA-04, CC-01.
// Test Type: Integration (Vitest + RTL + MSW, jsdom, the real shell over its services)
//
// Harness: renderWithRuntime from '@/test/render-with-runtime', MSW from '@/test/msw-server'.
// Mock boundary: the network (MSW), the live event source and next/navigation. Real: "My access" with its connections section and the
//   `mcpConnections` store, the conversation's feed with the waiting stack and the connect card.
// Proven elsewhere and not repeated here: that the token never reaches the model, the logs, the audit or another user, and the
//   card's server-side outcomes (API e2e UC-1 .. UC-5, UC-E1 .. UC-E3).

import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { afterEach, describe, expect, it } from 'vitest';

import {
  AGENTS_CONNECT_CONFIRMATION,
  type McpConnection,
} from '@overture-os/contracts';
import {
  confirmation,
  conversationView,
  historyEntry,
  threadList,
  threadSummary,
} from '@overture-os/contracts/testing';

import { server, threadListHandler } from '@/test/msw-server';
import { renderWithRuntime } from '@/test/render-with-runtime';

const API = 'http://api.test';
const SERVER = 'tracker';
const TOKEN = 'tracker-token-9f3a';
const NOT_CONNECTED: McpConnection = {
  server: SERVER,
  url: 'https://tracker.example/mcp',
  mode: 'token',
  status: 'needs_auth',
};
const CONNECTED: McpConnection = {
  server: SERVER,
  url: 'https://tracker.example/mcp',
  mode: 'token',
  status: 'connected',
  expiresAt: null,
  schedules: [],
};
const FAILURE = { statusCode: 500, message: 'Internal server error' };

/** Every request the shell sent with its body, to find where the token went. */
function recordRequests(): Promise<{ at: string; body: string }>[] {
  const requests: Promise<{ at: string; body: string }>[] = [];
  server.events.on('request:start', ({ request }) => {
    const copy = request.clone();
    requests.push(
      copy
        .text()
        .then((body) => ({ at: `${request.method} ${request.url}`, body })),
    );
  });
  return requests;
}

/** The requests that carry the token anywhere: in the address or the body. */
async function carryingToken(
  requests: Promise<{ at: string; body: string }>[],
): Promise<{ at: string; body: string }[]> {
  return (await Promise.all(requests)).filter(
    ({ at, body }) => at.includes(TOKEN) || body.includes(TOKEN),
  );
}

describe('enterprise-access / personal-token - the token in "My access" and on the connect card', () => {
  afterEach(() => {
    server.events.removeAllListeners('request:start');
  });

  // AC-41.2, KD-1, KD-14 (MA-04). Catches: «Save» not sending `PUT /api/mcp/connections/:server/token` with the token, the token left
  //   in the field after a failed save, or the row not turning connected after a saved one.
  it.each([
    { name: 'saved: the form closes and the row is connected', status: 204 },
    {
      name: 'refused: the form stays with an empty field and the error',
      status: 500,
    },
  ])('MA-04: $name', async ({ status }) => {
    const bodies: unknown[] = [];
    let saved = false;
    server.use(
      threadListHandler(() => HttpResponse.json(threadList([]))),
      http.get(`${API}/api/mcp/connections`, () =>
        HttpResponse.json([saved ? CONNECTED : NOT_CONNECTED]),
      ),
      http.put(
        `${API}/api/mcp/connections/${SERVER}/token`,
        async ({ request }) => {
          bodies.push(await request.json());
          saved = status === 204;
          return status === 204
            ? new HttpResponse(null, { status })
            : HttpResponse.json(FAILURE, { status });
        },
      ),
    );
    const user = userEvent.setup();
    renderWithRuntime({ pathname: '/account' });

    await user.click(
      await screen.findByRole('button', { name: 'Enter token' }),
    );
    const field = screen.getByLabelText(`Personal token ${SERVER}`);
    await user.type(field, TOKEN);
    // The connections section stands first on the page; the assistant's name below has its own "Save".
    await user.click(screen.getAllByRole('button', { name: 'Save' })[0]!);

    await waitFor(() => expect(bodies).toEqual([{ token: TOKEN }]));
    if (status === 204) {
      expect(
        await screen.findByRole('button', { name: 'Replace token' }),
      ).toBeInTheDocument();
      expect(screen.getByText('Connected')).toBeInTheDocument();
      expect(screen.queryByLabelText(`Personal token ${SERVER}`)).toBeNull();
    } else {
      expect(
        await screen.findByText(
          `Couldn't save the ${SERVER} token. Paste it again.`,
        ),
      ).toBeInTheDocument();
      expect(screen.getByLabelText(`Personal token ${SERVER}`)).toHaveValue('');
    }
  });

  // AC-42.1, AC-42.3, KD-3, KD-14 (CC-01; Test Strategy, «Веб»: one card test). Catches: the token sent anywhere but the decision's body
  //   (the conversation's message, an address, another request), left in the card's field after «Connect» failed, or «Not now» sending
  //   anything but a refusal.
  it('CC-01: «Connect» sends the token only in the decision body and empties the field; «Not now» declines', async () => {
    const thread = threadSummary({ id: 'c1', title: 'Sprint report' });
    const card = confirmation({
      decisionId: 'd-connect',
      agentId: 'root',
      description: 'Chat',
      kind: AGENTS_CONNECT_CONFIRMATION,
      tool: 'connect_server',
      server: null,
      args: { server: SERVER },
      content: {
        server: SERVER,
        url: 'https://tracker.example/mcp',
        mode: 'token',
      },
    });
    const decisions: unknown[] = [];
    server.use(
      threadListHandler(() => HttpResponse.json(threadList([thread]))),
      http.get(`${API}/api/threads/c1`, () => HttpResponse.json(thread)),
      http.get(`${API}/api/threads/c1/history`, () =>
        HttpResponse.json(
          conversationView({
            thread,
            chat: {
              status: 'awaiting_confirmation',
              failureReason: null,
              rootAgentId: 'root',
              model: 'claude-haiku-4-5',
              reasoning: 'off',
              retryable: false,
              compactable: false,
              waitReason: null,
              contextTokens: null,
              compactionThreshold: 180_000,
              cli: null,
              costUsd: 0,
            },
            entries: [
              historyEntry({
                kind: 'task',
                seq: 1,
                content: { text: 'Collect the sprint tickets' },
              }),
            ],
            decisions: [card],
          }),
        ),
      ),
      http.post(`${API}/api/decisions/d-connect`, async ({ request }) => {
        decisions.push(await request.json());
        // The first answer fails, so the field's emptying is seen on a failure, where the card stays.
        return decisions.length === 1
          ? HttpResponse.json(FAILURE, { status: 500 })
          : HttpResponse.json({ outcome: 'resolved' });
      }),
    );
    const requests = recordRequests();
    const user = userEvent.setup();
    renderWithRuntime({ pathname: '/chat/c1' });

    const field = await screen.findByLabelText(`Personal token ${SERVER}`);
    await user.type(field, TOKEN);
    await user.click(screen.getByRole('button', { name: 'Connect' }));

    expect(
      await screen.findByText(
        `Couldn't connect ${SERVER}. Paste the token again.`,
      ),
    ).toBeInTheDocument();
    expect(field).toHaveValue('');
    expect(decisions).toEqual([{ approve: true, token: TOKEN }]);
    expect(await carryingToken(requests)).toEqual([
      expect.objectContaining({ at: `POST ${API}/api/decisions/d-connect` }),
    ]);

    await user.click(screen.getByRole('button', { name: 'Not now' }));
    await waitFor(() => expect(decisions).toHaveLength(2));
    expect(decisions[1]).toEqual({ approve: false });
  });
});
