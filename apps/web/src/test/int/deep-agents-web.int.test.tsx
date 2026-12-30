// deep-agents / web - integration tests (Vitest + RTL + MSW 2, jsdom)
// Design Doc: docs/features/deep-agents/design-agent-types.md (v1.3), Test Strategy UC-10 (the task list and the record
//   card in the library), §KD-6 and §C3 web (the panel, the tab «Plan», the «Record» card); UXRD: docs/features/deep-agents/uxrd.md
//   DA-04, DA-05, DA-11, DA-12, DA-13, MC-9–MC-14, MC-24, MC-25; design-task-list.md KD-5 (the tab «Plan» shows the conversation's list).
// Budget Used: WEB-1 and WEB-2 of the part (work plan phases 9 and 8); improvements design-web.md UC-8 (the tree of the conversation's agents).
// Test Type: Integration.
//
// Harness (src/test/, same as agent-platform-web.int.test.tsx and self-learning-web.int.test.tsx): `renderWithRuntime({ pathname })`
//   mounts ChatRuntimeProvider + ChatShell + Toaster with mocked next/navigation; MSW server from '@/test/msw-server'
//   (`onUnhandledRequest: 'error'`); fixtures of '@/test/fixtures', built to pass the schemas of `packages/contracts`.
// Mock boundary: network (MSW), next/navigation, the event source of LiveStore. Real: the shell, LiveStore, FeedStore, to-feed,
//   `changedFields`, DecisionCard, DefinitionView, RecordPage, DeepAgentCard, SessionTaskList and AgentTab. Do NOT mock
//   any of them.
//
// Server-side proofs are NOT repeated here: the save's version check and the refusal's path and rule are the API tests of the part
//   (apps/api/test/deep-agents-agent-types.int.e2e-spec.ts). Every server answer below is scripted; the test proves what the browser shows.

import {
  type ConversationView,
  type LibraryChoices,
  type Subagent,
} from '@overture-os/contracts';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import {
  agentPageView,
  fixtureTime,
  historyEntry,
  conversationView,
  threadSummary,
  confirmation,
  fixtureId,
  agentNode,
  recordConfirmation,
  threadList,
  deepAgentContent,
} from '@overture-os/contracts/testing';
import {
  deepAgentOrigin,
  deepAgentRunView,
  delegation,
  recordDetail,
  sessionTask,
} from '@/test/fixtures';
import { server, threadListHandler } from '@/test/msw-server';
import { saveAgentTab } from '@/test/panel';
import { renderWithRuntime } from '@/test/render-with-runtime';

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

/** The run of the deep agent «Payment error review» started from the conversation. */
const DEEP_RUN_ID = 'deep-1';
const deepOrigin = () => ({
  ...deepAgentOrigin(),
  recordId: DEEP_AGENT_ID,
  name: DEEP_AGENT_NAME,
  builtinKey: null,
});

/** The plan's rows as a screen reader reads their expand buttons: «{subject}, {status}». */
function taskRows(list: HTMLElement): (string | null)[] {
  return within(list)
    .getAllByRole('button')
    .map((row) => row.textContent);
}

/** The subagent row of the team list, by the subagent's name. */
function subagentRow(list: HTMLElement, name: string): HTMLElement {
  const row = within(list).getByText(name).closest('li');
  if (row === null) throw new Error(`no subagent row «${name}»`);
  return row;
}

describe('deep-agents / web - integration (jsdom + MSW)', () => {
  // AC: AC-29.1 "A deep agent in the library opens as a read-only card" (UXRD DA-13)
  // Behavior: Anna opens her deep agent with two subagents, «Writer» writing the answer -> the card shows the team with «writes the answer»
  //   on «Writer» and «Who writes the answer — Writer», and not one field to type into.
  // Catches: a deep agent opened by an editor form again (KD-1: the chat changes it, not a form), or a card that loses the team or its final
  //   subagent - no unit test sees the record page's choice of the card.
  // @category: core-functionality
  // @dependency: RecordPage, DeepAgentCard, DefinitionView, MSW, next/navigation mock
  // @complexity: low
  it('WEB-2 (a): the deep agent card shows the team with its final subagent and offers no field to edit', async () => {
    // Arrange: Anna's deep agent «Payment error review» with «Analyst» and «Writer», «Writer» writes the answer
    const record = recordDetail({
      id: DEEP_AGENT_ID,
      kind: 'deep_agent',
      name: DEEP_AGENT_NAME,
      description: 'Looks for the causes of payment errors',
      content: deepAgentContent({
        subagents: [
          subagent('Analyst', 'Looks for the causes of errors'),
          subagent('Writer', 'Writes a summary of the findings'),
        ],
        finalSubagent: 'Writer',
      }),
    });
    server.use(
      threadListHandler(() => HttpResponse.json(threadList([]))),
      http.get(`${API}/api/library/${DEEP_AGENT_ID}`, () =>
        HttpResponse.json(record),
      ),
      http.get(`${API}/api/library/choices`, () =>
        HttpResponse.json({
          servers: ['logs'],
          defaultModel: MODEL,
          defaultMaxTurns: 40,
        } satisfies LibraryChoices),
      ),
    );

    // Act
    renderWithRuntime({ pathname: `/library/${DEEP_AGENT_ID}` });
    const team = await screen.findByRole('list', { name: TEAM_LIST });

    // Assert (AC-29.1): the team with its final subagent; nothing on the page can be typed into
    expect(within(team).getAllByRole('listitem')).toHaveLength(2);
    expect(
      within(subagentRow(team, 'Writer')).getByText('writes the answer'),
    ).toBeInTheDocument();
    expect(
      within(subagentRow(team, 'Analyst')).queryByText('writes the answer'),
    ).toBeNull();
    const main = screen.getByRole('main');
    expect(
      within(main).getByText('Who writes the answer').closest('div'),
    ).toHaveTextContent('Writer');
    for (const role of ['textbox', 'combobox', 'spinbutton'] as const) {
      expect(within(main).queryAllByRole(role)).toHaveLength(0);
    }
  });

  // AC: AC-06.1 "The chat edits a record only through a confirmation card" (view); AC-06.4 (refusal view, KD-4); PRD Risks «A weak model sends
  //   an incomplete record» (UXRD DA-11, MC-24)
  // Behavior: the chat proposes an edit of «Payment error review»: «Analyst» gets a new instruction, «Collector» is left out and «Writer»
  //   comes in -> the card «Change “Payment error review”» marks «Analyst» «changed», «Writer» «new», says «Removed: Collector» and
  //   marks nothing else.
  // Catches: an omitted subagent the card does not name (the person would approve a team that silently lost a member), and a mark on
  //   what did not change.
  // @category: core-functionality
  // @dependency: to-feed, DecisionCard, DefinitionView, changedFields, FeedStore, LiveStore, MSW, next/navigation mock
  // @complexity: medium
  it('WEB-2 (b): the edit card marks changed, new and removed subagents', async () => {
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

    // Assert 1 (DA-11, MC-24): the changed, the new and the removed subagent are named; nothing else is marked
    expect(
      within(subagentRow(team, 'Analyst')).getByText('changed'),
    ).toBeInTheDocument();
    expect(
      within(subagentRow(team, 'Writer')).getByText('new'),
    ).toBeInTheDocument();
    expect(within(edit).getByText('Removed: Collector')).toBeInTheDocument();
    expect(within(edit).getAllByText('changed')).toHaveLength(1);
  });

  // Behavior: Anna's conversation started «Log review», which works, and the deep agent «Payment error review», whose subagent waits
  //   for her decision -> the tree above the composer is collapsed and counts them -> opened, it shows the deep agent first as waiting
  //   with its subagent nested under it -> she chooses the deep agent -> its chat opens as a tab.
  // Catches: a deep agent shown as working while its subagent waits, a nested agent missing from the tree or not in a list of its
  //   own, a row that opens no tab - the rule's rows in to-feed.test.ts do not see the tree and the panel in the real shell.
  // @category: core-functionality
  // @dependency: Thread, FeedTray, ConversationAgents, orderAgents, FeedStore, PanelStore, MSW, next/navigation mock
  // @complexity: low
  it('UC-8: the tree shows the waiting deep agent first with its subagent under it, and choosing it opens its chat', async () => {
    // Arrange: a working agent and a deep agent with a waiting subagent and its open decision
    const thread = threadSummary({ id: 'a', title: 'Payment errors' });
    const view: ConversationView = conversationView({
      thread,
      chat: {
        status: 'working',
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
          content: { text: 'Why are payments failing?' },
        }),
      ],
      agents: [
        agentNode({
          agentId: 'logs',
          name: 'Log review',
          description: 'Log review',
          status: 'working',
          createdAt: fixtureTime(1),
        }),
        agentNode({
          agentId: DEEP_RUN_ID,
          name: DEEP_AGENT_NAME,
          description: DEEP_AGENT_NAME,
          origin: deepOrigin(),
          status: 'working',
          createdAt: fixtureTime(1.5),
          children: [
            agentNode({
              agentId: 'sub',
              description: 'Gateway check',
              parentId: DEEP_RUN_ID,
              status: 'awaiting_confirmation',
              createdAt: fixtureTime(2),
            }),
          ],
        }),
      ],
      decisions: [
        confirmation({
          decisionId: 'd-sub',
          agentId: 'sub',
          createdAt: fixtureTime(2.5),
        }),
      ],
    });
    server.use(
      threadListHandler(() => HttpResponse.json(threadList([thread]))),
      http.get(`${API}/api/threads/a`, () => HttpResponse.json(thread)),
      http.get(`${API}/api/threads/a/history`, () => HttpResponse.json(view)),
      http.get(`${API}/api/agents/${DEEP_RUN_ID}/run`, () =>
        HttpResponse.json(deepAgentRunView({ origin: deepOrigin() })),
      ),
      http.get(`${API}/api/agents/${DEEP_RUN_ID}/history`, () =>
        HttpResponse.json(
          agentPageView({
            agent: {
              agentId: DEEP_RUN_ID,
              name: DEEP_AGENT_NAME,
              origin: deepOrigin(),
              status: 'working',
              threadId: 'a',
            },
          }),
        ),
      ),
    );
    const user = userEvent.setup();
    renderWithRuntime({
      pathname: '/chat/a',
      media: { '(min-width: 1024px)': true, '(min-width: 768px)': true },
    });

    // Assert 1: the tree above the composer is collapsed and counts every agent, the nested one included
    const tree = await screen.findByRole('region', {
      name: 'Conversation agents',
    });
    const heading = within(tree).getByRole('button', {
      name: 'Agents · 3 waiting 2 · working 1',
    });
    expect(heading).toHaveAttribute('aria-expanded', 'false');
    expect(within(tree).queryByRole('list')).toBeNull();

    // Act 1: open it
    await user.click(heading);

    // Assert 2: the waiting deep agent first, its subagent in a list of its own under it
    const row = (name: RegExp) => within(tree).getByRole('button', { name });
    const deep = row(/^Payment error review, Waiting for you, /);
    const sub = row(/^Gateway check, Waiting for you, /);
    expect(within(tree).getAllByRole('button')).toEqual([
      heading,
      deep,
      sub,
      row(/^Log review, Working, /),
    ]);
    expect(sub.closest('ul')?.closest('li')).toBe(deep.closest('li'));

    // Act 2: choose the deep agent
    await user.click(deep);

    // Assert 3: its chat is the selected tab of the panel
    expect(
      await screen.findByRole('tab', { name: DEEP_AGENT_NAME }),
    ).toHaveAttribute('aria-selected', 'true');
  });

  // AC: AC-04.1 "The user sees the deep agent's plan on its page" (view); AC-23.3 "The user sees the deep agent's delegations"
  //   (view); UXRD DA-04, DA-09, MC-10, MC-11
  // Behavior: Anna chooses «Plan» in the deep agent's tab of the panel -> its tasks with their statuses
  //   in place of the feed, the composer under it, and under the tasks «Delegations · 3» with the summary: «Plan» done with the start of
  //   its answer, «Collection» failed with its reason, «Collection» running on task 1 - each row opens its subagent's chat as a tab of the conversation's panel.
  // Catches: a «Plan» that drops the composer, a delegation row
  //   without its status, subagent, chat or task label, and a tab count that adds the delegations to the tasks.
  // @category: core-functionality
  // @dependency: PanelTabs, AgentTab, SessionTaskList, Thread, MSW, next/navigation mock
  // @complexity: medium
  it('WEB-1 (d): «Plan» in the tab of the deep agent shows the tasks and the delegations', async () => {
    // Arrange: a conversation with the deep agent's tab open, a list of two tasks and three delegations
    const thread = threadSummary({ id: 'a', title: 'Payment errors' });
    const page = agentPageView({
      agent: {
        agentId: DEEP_RUN_ID,
        name: DEEP_AGENT_NAME,
        origin: deepOrigin(),
        status: 'working',
        threadId: 'a',
      },
      entries: [
        historyEntry({
          kind: 'task',
          seq: 1,
          content: { text: 'Why are payments failing?' },
        }),
      ],
    });
    const tasks = [
      sessionTask({
        id: 1,
        subject: 'Collect logs for the night',
        status: 'completed',
      }),
      sessionTask({ id: 2, subject: 'Find the cause of the declines' }),
    ];
    const delegations = [
      delegation({
        agentId: 'sub-plan',
        subagent: 'Plan',
        item: 'Split the question into directions',
        status: 'completed',
        answer: 'Three directions: gateway, bank, anti-fraud',
      }),
      delegation({
        agentId: 'sub-guides',
        subagent: 'Collection',
        item: 'On-call guides',
        status: 'failed',
        reason: 'step limit reached',
      }),
      delegation({
        agentId: 'sub-logs',
        subagent: 'Collection',
        item: 'Gateway logs',
      }),
    ];
    server.use(
      threadListHandler(() => HttpResponse.json(threadList([thread]))),
      http.get(`${API}/api/threads/a`, () => HttpResponse.json(thread)),
      http.get(`${API}/api/threads/a/history`, () =>
        HttpResponse.json(conversationView({ thread })),
      ),
      http.get(`${API}/api/agents/${DEEP_RUN_ID}/history`, () =>
        HttpResponse.json(page),
      ),
      http.get(`${API}/api/agents/${DEEP_RUN_ID}/run`, () =>
        HttpResponse.json(deepAgentRunView({ origin: deepOrigin() })),
      ),
      http.get(`${API}/api/agents/${DEEP_RUN_ID}/tasks`, () =>
        HttpResponse.json({ tasks, delegations }),
      ),
    );

    saveAgentTab('a', { agentId: DEEP_RUN_ID, name: DEEP_AGENT_NAME });
    const user = userEvent.setup();
    renderWithRuntime({
      pathname: '/chat/a',
      media: { '(min-width: 1024px)': true, '(min-width: 768px)': true },
    });

    // Act
    const tab = await screen.findByRole('complementary', { name: 'Panel' });
    const tasksTab = await within(tab).findByRole('tab', { name: 'Plan · 2' });
    await user.click(tasksTab);

    // Assert 1 (AC-04.1, DA-04): «Plan · 2» chosen - the count is the tasks only -, the tasks with their statuses, the composer stays
    expect(tasksTab).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('tab', { name: 'Activity' })).toHaveAttribute(
      'aria-selected',
      'false',
    );
    expect(taskRows(within(tab).getByRole('list', { name: 'Plan' }))).toEqual([
      'Collect logs for the night, Completed',
      'Find the cause of the declines, Pending',
    ]);
    expect(within(tab).getByRole('textbox')).toBeInTheDocument();

    // Assert 2 (AC-23.3, DA-09, MC-10, MC-11): the heading, the summary of non-zero statuses, a button per delegation
    expect(
      screen.getByRole('heading', { name: 'Delegations · 3' }),
    ).toBeInTheDocument();
    expect(
      screen.getByText('running 1 · done 1 · failed 1'),
    ).toBeInTheDocument();
    const rows = within(
      screen.getByRole('list', { name: 'Delegations' }),
    ).getAllByRole('button');
    expect(rows.map((row) => row.getAttribute('aria-label'))).toEqual([
      'Plan: Split the question into directions, Done',
      'Collection: On-call guides, Failed',
      'Collection: Gateway logs, Running',
    ]);
    expect(
      within(rows[0]).getByText(
        'Done · Three directions: gateway, bank, anti-fraud',
      ),
    ).toBeInTheDocument();
    expect(
      within(rows[1]).getByText('Failed · step limit reached'),
    ).toBeInTheDocument();

    // Act 2: a row opens its own subagent's chat as the next tab
    await user.click(rows[1]);
    expect(
      await within(tab).findByRole('tab', { name: 'On-call guides' }),
    ).toHaveAttribute('aria-selected', 'true');
  });
});
