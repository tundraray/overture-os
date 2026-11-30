// deep-agents / web - integration tests (Vitest + RTL + MSW 2, jsdom)
// Design Doc: docs/features/deep-agents/design-agent-types.md (v1.3), Test Strategy UC-10 (the diagram panel, the task list and the record
//   card in the library), §KD-6 and §C3 web (the panel, the tab «Plan», the «Record» card); UXRD: docs/features/deep-agents/uxrd.md
//   DA-04, DA-05, DA-11, DA-12, DA-13, MC-9–MC-14, MC-24, MC-25; design-task-list.md KD-5 (the tab «Plan» shows the conversation's list).
// Budget Used: WEB-1 and WEB-2 of the part (work plan phases 9 and 8); improvements design-web.md UC-8 (the strip «Conversation agents»).
// Test Type: Integration.
//
// Harness (src/test/, same as agent-platform-web.int.test.tsx and self-learning-web.int.test.tsx): `renderWithRuntime({ pathname })`
//   mounts ChatRuntimeProvider + ChatShell + Toaster with mocked next/navigation; MSW server from '@/test/msw-server'
//   (`onUnhandledRequest: 'error'`); fixtures of '@/test/fixtures', built to pass the schemas of `packages/contracts`.
// Mock boundary: network (MSW), next/navigation, the event source of LiveStore. Real: the shell, LiveStore, FeedStore, toFeed,
//   `changedFields`, DecisionCard, DefinitionView, RecordPage, DeepAgentCard, the panel «Diagram», SessionTaskList and AgentScreen. Do NOT mock
//   any of them.
//
// Server-side proofs are NOT repeated here: the save's version check and the refusal's path and rule are the API tests of the part
//   (apps/api/test/deep-agents-agent-types.int.e2e-spec.ts). Every server answer below is scripted; the test proves what the browser shows.

import {
  DecisionRequestSchema,
  type Confirmation,
  type ConversationView,
  type DecisionResponse,
  type LibraryChoices,
  type SessionTaskView,
  type Subagent,
} from '@overture-os/contracts';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import {
  agentNode,
  agentPageView,
  confirmation,
  conversationView,
  deepAgentContent,
  deepAgentOrigin,
  deepAgentRunView,
  delegation,
  fixtureId,
  fixtureTime,
  historyEntry,
  recordConfirmation,
  recordDetail,
  sessionTask,
  threadList,
  threadSummary,
} from '@/test/fixtures';
import { server } from '@/test/msw-server';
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

/** Desktop: the panel «Diagram» sits beside the feed and opens by itself (UXRD DA-12, Responsive Behavior). */
const DESKTOP = { '(min-width: 1024px)': true, '(min-width: 768px)': true };

/** The run of the deep agent «Payment error review» started from the conversation. */
const DEEP_RUN_ID = 'deep-1';
const deepOrigin = () => ({
  ...deepAgentOrigin(),
  recordId: DEEP_AGENT_ID,
  name: DEEP_AGENT_NAME,
  builtinKey: null,
});

/** The task list's rows as their expand buttons read them (MC-12): «Step {N}: {subject}, {status}». */
function taskRows(list: HTMLElement): (string | null)[] {
  return within(list)
    .getAllByRole('button')
    .map((row) => row.getAttribute('aria-label'));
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
      http.get(`${API}/api/threads`, () => HttpResponse.json(threadList([]))),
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
  //   marks nothing else -> Anna presses «Save changes», the save is refused -> the card ends «Not saved:» with the platform's
  //   text as is.
  // Catches: an omitted subagent the card does not name (the person would approve a team that silently lost a member), a mark on what did
  //   not change, and an approved card that reads as saved when the save was refused.
  // @category: core-functionality
  // @dependency: toFeed, DecisionCard, DefinitionView, changedFields, FeedStore, LiveStore, MSW, next/navigation mock
  // @complexity: medium
  it('WEB-2 (b, c): the edit card marks changed, new and removed subagents, and a refusal after approval shows the platform text', async () => {
    // Arrange: the open card of the chat's `edit_record`; the save after approval is refused
    const refusal =
      'recordId: the record changed after the card was shown; read it again and propose the change anew';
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
        next,
        previous,
      },
      { decisionId: 'd-edit', createdAt: fixtureTime(2) },
    );
    const thread = threadSummary({ id: 'a', title: 'Review edit' });
    let view: ConversationView = conversationView({
      thread,
      chat: {
        status: 'awaiting_confirmation',
        failureReason: null,
        rootAgentId: 'root',
        model: 'claude-haiku-4-5',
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
      http.get(`${API}/api/threads`, () =>
        HttpResponse.json(threadList([thread])),
      ),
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
      http.post(`${API}/api/decisions/:decisionId`, async ({ request }) => {
        const body = DecisionRequestSchema.parse(await request.json());
        const resolved: Confirmation = {
          ...card,
          status: 'resolved',
          resolution: { approve: body.approve, args: card.args },
          resolvedAt: fixtureTime(2.5),
        };
        view = {
          ...view,
          chat: { ...view.chat, status: 'idle' },
          decisions: [resolved],
          entries: [
            ...view.entries,
            historyEntry({
              kind: 'tool_result',
              seq: 3,
              content: {
                callId: 'c1',
                tool: 'edit_record',
                server: null,
                args: card.args,
                outcome: 'refused',
                refusalReason: 'version_conflict',
                text: refusal,
              },
            }),
          ],
        };
        return HttpResponse.json({
          outcome: 'resolved',
        } satisfies DecisionResponse);
      }),
    );
    const user = userEvent.setup();
    renderWithRuntime({ pathname: '/chat/a' });

    // Act 1: the card stands in the feed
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

    // Act 2: approve; the save is refused
    await user.click(
      within(edit).getByRole('button', { name: 'Save changes' }),
    );

    // Assert 2 (AC-06.4, KD-4): «Not saved:» and the platform's text as is; the card asks nothing more
    const done = await waitFor(() => {
      const element = document.querySelector<HTMLElement>(
        '[data-decision-id="d-edit"]',
      );
      expect(element).toHaveAttribute('data-state', 'failed');
      return element;
    });
    if (done === null) throw new Error('the decision card left the feed');
    expect(within(done).getByText(`Not saved: ${refusal}`)).toBeInTheDocument();
    expect(
      within(done).queryByRole('button', { name: 'Save changes' }),
    ).toBeNull();
  });

  // AC: AC-15.1 "The employee sees the conversation's task list, and it updates without a reload" (UXRD DA-12, KD-3, KD-7; design-task-list.md KD-5)
  // Behavior: Anna's conversation has no task and a deep agent with its own list -> the chat creates three tasks (a `tree` note) -> the panel
  //   opens by itself on «Plan · 3», focus stays in the feed, and shows the conversation's tasks: the one in progress with its in-progress
  //   text -> the chat finishes task 2 and starts task 3 (another note) -> the rows follow without a reload.
  // Catches: a tab that shows a deep agent's list instead of the conversation's, a list read once and never again, and a panel that does not
  //   open on the first task or steals focus - no unit test sees the live note, the shell and the panel together.
  // @category: core-functionality
  // @dependency: ChatShell, SchemaAutoOpen, SchemaPanel, SessionTaskList, FeedStore, LiveStore, MSW, next/navigation mock
  // @complexity: medium
  it('WEB-1: the panel opens on the first tasks of the conversation and its tab «Plan» follows them after each `tree` note', async () => {
    // Arrange: the conversation «a» (root «root») with no task; a deep agent it started keeps a list of its own
    let tasks: SessionTaskView[] = [];
    const thread = threadSummary({ id: 'a', title: 'Releases and incidents' });
    const view: ConversationView = conversationView({
      thread,
      entries: [
        historyEntry({
          kind: 'task',
          seq: 1,
          content: { text: 'Compare releases of the year with incidents' },
        }),
      ],
      agents: [
        agentNode({
          agentId: DEEP_RUN_ID,
          name: DEEP_AGENT_NAME,
          origin: deepOrigin(),
          status: 'working',
          createdAt: fixtureTime(1),
        }),
      ],
    });
    server.use(
      http.get(`${API}/api/threads`, () =>
        HttpResponse.json(threadList([thread])),
      ),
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
      http.get(`${API}/api/agents/${DEEP_RUN_ID}/run`, () =>
        HttpResponse.json(deepAgentRunView({ origin: deepOrigin() })),
      ),
      http.get(`${API}/api/agents/root/tasks`, () =>
        HttpResponse.json({ tasks, delegations: [] }),
      ),
      http.get(`${API}/api/agents/${DEEP_RUN_ID}/tasks`, () =>
        HttpResponse.json({
          tasks: [
            sessionTask({
              id: 1,
              subject: 'Collect logs for the night',
              status: 'in_progress',
            }),
          ],
          delegations: [],
        }),
      ),
    );
    const { live } = renderWithRuntime({ pathname: '/chat/a', media: DESKTOP });
    await screen.findByText('Compare releases of the year with incidents');
    expect(screen.queryByRole('complementary', { name: 'Diagram' })).toBeNull();

    // Act 1: the chat created three tasks and started the second
    tasks = [
      sessionTask({
        id: 1,
        subject: 'Find releases of the year',
        status: 'completed',
      }),
      sessionTask({
        id: 2,
        subject: 'Compare with the incidents',
        status: 'in_progress',
        progressLabel: 'Comparing releases with incidents',
      }),
      sessionTask({ id: 3, subject: 'Write a summary' }),
    ];
    live.emit('change', { threadId: 'a', kind: 'state' });

    // Assert 1 (AC-15.1, KD-7): the panel opened by itself on «Plan · 3», focus stayed out of it, the conversation's tasks are listed
    const panel = await screen.findByRole('complementary', { name: 'Diagram' });
    const tasksTab = await within(panel).findByRole('tab', {
      name: 'Plan · 3',
    });
    expect(tasksTab).toHaveAttribute('aria-selected', 'true');
    expect(panel.contains(document.activeElement)).toBe(false);
    const list = within(panel).getByRole('list', { name: 'Plan' });
    expect(taskRows(list)).toEqual([
      'Step 1: Find releases of the year, Completed',
      'Step 2: Compare with the incidents, In progress',
      'Step 3: Write a summary, Pending',
    ]);
    expect(
      within(list).getByText('In progress · Comparing releases with incidents'),
    ).toBeInTheDocument();

    // Act 2: task 2 is done, task 3 is in progress
    tasks = [
      tasks[0],
      sessionTask({
        id: 2,
        subject: 'Compare with the incidents',
        status: 'completed',
      }),
      sessionTask({
        id: 3,
        subject: 'Write a summary',
        status: 'in_progress',
        progressLabel: 'Writing the summary',
      }),
    ];
    live.emit('change', { threadId: 'a', kind: 'state' });

    // Assert 2 (AC-15.1): the rows follow without a reload.
    // A change within a second of the previous read is read at the end of that second, hence the longer wait.
    await waitFor(
      () => {
        expect(
          taskRows(within(panel).getByRole('list', { name: 'Plan' })),
        ).toEqual([
          'Step 1: Find releases of the year, Completed',
          'Step 2: Compare with the incidents, Completed',
          'Step 3: Write a summary, In progress',
        ]);
      },
      { timeout: 3000 },
    );
    expect(
      within(panel).getByText('In progress · Writing the summary'),
    ).toBeInTheDocument();
  });

  // AC: improvements AC-12.1 "The agents strip: a working one and a waiting one, a choice leads to the card" (UXRD IM-11, MC-12; design-web.md, UC-8)
  // Behavior: Anna's conversation started «Log review», which works, and the deep agent «Payment error review», whose subagent waits
  //   for her decision -> the strip «Conversation agents» shows both, the deep agent first as waiting -> she chooses it -> focus lands on the
  //   subagent's decision card.
  // Catches: a deep agent shown as working while its subagent waits (and so a strip that leads nowhere useful), and a choice whose focus
  //   never reaches the card - the rule's rows in to-feed.test.ts do not see the anchors and the focus in the real feed.
  // @category: core-functionality
  // @dependency: Thread, FeedTray, AgentsStrip, stripAgents, RunCard, DecisionCard, FeedStore, MSW, next/navigation mock
  // @complexity: low
  it('UC-8: the strip shows the waiting deep agent first and choosing it moves focus to its subagent decision card', async () => {
    // Arrange: a working agent and a deep agent with a waiting subagent and its open decision
    const thread = threadSummary({ id: 'a', title: 'Payment errors' });
    const view: ConversationView = conversationView({
      thread,
      chat: {
        status: 'working',
        failureReason: null,
        rootAgentId: 'root',
        model: 'claude-haiku-4-5',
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
          status: 'working',
          createdAt: fixtureTime(1),
        }),
        agentNode({
          agentId: DEEP_RUN_ID,
          name: DEEP_AGENT_NAME,
          origin: deepOrigin(),
          status: 'working',
          createdAt: fixtureTime(1.5),
          children: [
            agentNode({
              agentId: 'sub',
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
      http.get(`${API}/api/threads`, () =>
        HttpResponse.json(threadList([thread])),
      ),
      http.get(`${API}/api/threads/a`, () => HttpResponse.json(thread)),
      http.get(`${API}/api/threads/a/history`, () => HttpResponse.json(view)),
      http.get(`${API}/api/agents/${DEEP_RUN_ID}/run`, () =>
        HttpResponse.json(deepAgentRunView({ origin: deepOrigin() })),
      ),
    );
    const user = userEvent.setup();
    renderWithRuntime({ pathname: '/chat/a' });

    // Act 1: the strip stands above the composer
    const strip = await screen.findByRole('region', {
      name: 'Conversation agents',
    });

    // Assert 1 (AC-12.1, MC-12): both agents with their status, the waiting deep agent first
    expect(within(strip).getByText('Agents · 2')).toBeInTheDocument();
    expect(
      within(strip)
        .getAllByRole('button')
        .map((button) => button.getAttribute('aria-label')),
    ).toEqual([`${DEEP_AGENT_NAME}, Waiting for you`, 'Log review, Working']);

    // Act 2: choose the deep agent
    await user.click(
      within(strip).getByRole('button', {
        name: `${DEEP_AGENT_NAME}, Waiting for you`,
      }),
    );

    // Assert 2 (AC-12.1, IM-11): focus is on the subagent's decision card
    expect(document.activeElement).toBe(
      document.querySelector('[data-decision-id="d-sub"]'),
    );
    expect(document.activeElement).not.toBeNull();
  });

  // AC: AC-04.1 "The employee sees the deep agent's plan on its page" (view); AC-23.3 "The employee sees the deep agent's delegations"
  //   (view); UXRD DA-04 "The chosen tab lives in the address", DA-09, MC-10, MC-11
  // Behavior: Anna opens the address of the deep agent's tab «Plan» -> the page shows that tab chosen, its tasks with their statuses
  //   in place of the feed, the composer under it, and under the tasks «Delegations · 3» with the summary: «Plan» done with the start of
  //   its answer, «Collection» failed with its reason, «Collection» running on task 1 - each row a link to its subagent's page.
  // Catches: an address whose tab is lost (a link or «Back» lands on «Activity»), a tab that drops the composer, a delegation row
  //   without its status, subagent, link or task label, and a tab count that adds the delegations to the tasks.
  // @category: core-functionality
  // @dependency: parseShellRoute, AgentScreen, SessionTaskList, Thread, MSW, next/navigation mock
  // @complexity: medium
  it('WEB-1 (d): the deep agent page opened at its «Plan» address shows the tasks and the delegations under the chosen tab', async () => {
    // Arrange: the deep agent's page, a list of two tasks and three delegations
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
      http.get(`${API}/api/threads`, () => HttpResponse.json(threadList([]))),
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

    // Act
    renderWithRuntime({ pathname: `/agents/${DEEP_RUN_ID}/tasks` });

    // Assert 1 (AC-04.1, DA-04): «Plan · 2» chosen - the count is the tasks only -, the tasks with their statuses, the composer stays
    const tasksTab = await screen.findByRole('tab', { name: 'Plan · 2' });
    expect(tasksTab).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('tab', { name: 'Activity' })).toHaveAttribute(
      'aria-selected',
      'false',
    );
    expect(taskRows(screen.getByRole('list', { name: 'Plan' }))).toEqual([
      'Step 1: Collect logs for the night, Completed',
      'Step 2: Find the cause of the declines, Pending',
    ]);
    expect(screen.getByRole('textbox')).toBeInTheDocument();

    // Assert 2 (AC-23.3, DA-09, MC-10, MC-11): the heading, the summary of non-zero statuses, a link per delegation to its subagent
    expect(
      screen.getByRole('heading', { name: 'Delegations · 3' }),
    ).toBeInTheDocument();
    expect(
      screen.getByText('running 1 · done 1 · failed 1'),
    ).toBeInTheDocument();
    const links = within(
      screen.getByRole('list', { name: 'Delegations' }),
    ).getAllByRole('link');
    expect(
      links.map((link) => [
        link.getAttribute('aria-label'),
        link.getAttribute('href'),
      ]),
    ).toEqual([
      ['Plan: Split the question into directions, Done', '/agents/sub-plan'],
      ['Collection: On-call guides, Failed', '/agents/sub-guides'],
      ['Collection: Gateway logs, Running', '/agents/sub-logs'],
    ]);
    expect(
      within(links[0]).getByText(
        'Done · Three directions: gateway, bank, anti-fraud',
      ),
    ).toBeInTheDocument();
    expect(
      within(links[1]).getByText('Failed · step limit reached'),
    ).toBeInTheDocument();
  });
});
