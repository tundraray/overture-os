import { screen, within } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';

import { type ConversationView, type Subagent } from '@overture-os/contracts';
import {
  conversationView,
  deepAgentContent,
  fixtureId,
  fixtureTime,
  historyEntry,
  recordConfirmation,
  threadList,
  threadSummary,
} from '@overture-os/contracts/testing';

import { server } from '@/test/msw-server';
import { renderWithRuntime } from '@/test/render-with-runtime';
import { threadListHandler } from '@/test/web-handlers';

const API = 'http://api.test';
const MODEL = 'anthropic/claude-haiku-4-5';
const DEEP_AGENT_ID = fixtureId(71);
const DEEP_AGENT_NAME = 'Payment error review';
const TEAM_LIST = 'Subagents, the agent decides whom to call and when';

const subagent = (
  name: string,
  description: string,
  prompt = `You are ${name}.`,
): Subagent => ({
  name,
  description,
  prompt,
  servers: ['logs'],
  model: MODEL,
  maxTurns: 20,
  maxRuns: 3,
});

/** The subagent row of the team list, by the subagent's name. */
function subagentRow(list: HTMLElement, name: string): HTMLElement {
  const row = within(list).getByText(name).closest('li');
  if (row === null) throw new Error(`no subagent row «${name}»`);

  return row;
}

describe('deep-agents / web - integration (jsdom + MSW)', () => {
  it('the edit card marks changed, new and removed subagents', async () => {
    // Arrange: the open card of the chat's `edit_record`
    const description = 'Looks for the causes of payment errors';

    const previous = {
      name: DEEP_AGENT_NAME,
      description,
      content: deepAgentContent({
        subagents: [
          subagent('Analyst', 'Looks for the causes of errors'),
          subagent('Collector', 'Collects logs'),
        ],
      }),
      version: 4,
    };

    const next = {
      name: DEEP_AGENT_NAME,
      description,
      content: deepAgentContent({
        subagents: [
          subagent(
            'Analyst',
            'Looks for the causes of errors',
            'Read the logs first, then the tickets.',
          ),
          subagent('Writer', 'Writes a summary of the findings'),
        ],
      }),
    };

    const card = recordConfirmation(
      {
        action: 'edit',
        recordId: DEEP_AGENT_ID,
        kind: 'deep_agent',
        system: false,
        next,
        previous,
      },
      { decisionId: 'd-edit', createdAt: fixtureTime(2) },
    );

    const thread = threadSummary({ id: 'a', title: 'Review edit' });

    const view: ConversationView = conversationView({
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
          content: { text: 'Add a writer to the payment error review' },
        }),
        historyEntry({
          kind: 'model_answer',
          seq: 2,
          content: {
            text: 'I propose an edit.',
            toolCalls: [
              {
                callId: 'c1',
                tool: 'edit_record',
                server: null,
                args: card.args,
                state: 'awaiting_confirmation',
              },
            ],
          },
        }),
      ],
      decisions: [card],
    });

    server.use(
      threadListHandler(() => HttpResponse.json(threadList([thread]))),
      http.get(`${API}/api/threads/a`, () => HttpResponse.json(thread)),
      http.get(`${API}/api/threads/a/history`, ({ request }) => {
        const afterSeq = Number(
          new URL(request.url).searchParams.get('afterSeq'),
        );

        return HttpResponse.json({
          ...view,
          entries: view.entries.filter((entry) => entry.seq > afterSeq),
        });
      }),
    );

    renderWithRuntime({ pathname: '/chat/a' });

    // Act 1: the card stands in the waiting stack
    const edit = await screen.findByRole('group', {
      name: `Decision needed: Change “${DEEP_AGENT_NAME}”`,
    });

    const team = within(edit).getByRole('list', { name: TEAM_LIST });

    // Assert 1: the changed, the new and the removed subagent are named; nothing else is marked
    expect(
      within(subagentRow(team, 'Analyst')).getByText('changed'),
    ).toBeInTheDocument();

    expect(
      within(subagentRow(team, 'Writer')).getByText('new'),
    ).toBeInTheDocument();

    expect(within(edit).getByText('Removed: Collector')).toBeInTheDocument();
    expect(within(edit).getAllByText('changed')).toHaveLength(1);
  });
});
