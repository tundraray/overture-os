import { http, HttpResponse } from 'msw';

import type { AgentPageView } from '@overture-os/contracts';
import { fixtureId } from '@overture-os/contracts/testing';

import { toolCall, turnOf } from '../testing/turns';

export const AGENT_ENTRIES = turnOf(
  [
    [
      toolCall(
        'c1',
        'search',
        { query: 'checkout timeout' },
        { server: 'logs' },
      ),
      { text: '14 matches in the payment service.' },
    ],
  ],
  { answer: 'The payment gateway answered in **31 seconds**.' },
);

export const PARENT = fixtureId(70);

export const agentHistory = (view: AgentPageView) =>
  http.get(`/api/agents/${view.agent.agentId}/history`, () =>
    HttpResponse.json(view),
  );
