// feed-widgets / web - integration tests (Vitest + RTL + MSW 2, jsdom)
// Design Doc: docs/features/feed-widgets/design-web.md (KD-2, KD-3, KD-5, KD-6, Flow 1, Flow 3); UXRD FW-01 – FW-09; PRD FR-03,
//   FR-04, FR-06, FR-08, FR-09.
//
// Harness (src/test/): `renderWithRuntime({ pathname })` mounts the shell with mocked next/navigation and a test live source;
//   MSW server from '@/test/msw-server' (`onUnhandledRequest: 'error'`); answers built to pass the schemas of `packages/contracts`.
// Mock boundary: network (MSW), next/navigation, the event source of LiveStore. The panel store, the feed stores, to-feed, the
//   widget registry, assistant-ui and every component are real.
//
// Lower levels hold the rules these tests only wire: the panel store's matching, closing and saving rules
//   (panel-store.test.ts), the item tab states (tab-state.test.tsx), the waiting stack's choice (to-feed.test.ts).
// A reload is a new mount of the shell over the same `localStorage`.

import type { Document, ThreadSummary } from '@overture-os/contracts';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import {
  agentPageView,
  fixtureTime,
  historyEntry,
} from '@overture-os/contracts/testing';
import {
  agentNode,
  confirmation,
  conversationView,
  conversationWithTurns,
  fixtureId,
  sessionTask,
  threadList,
  threadSummary,
} from '@/test/fixtures';
import { createTestLiveSource } from '@/test/live-source';
import { server, threadListHandler } from '@/test/msw-server';
import { renderWithRuntime } from '@/test/render-with-runtime';

const API = 'http://api.test';
const DESKTOP = { '(min-width: 1024px)': true, '(min-width: 768px)': true };
const THREAD = threadSummary({ id: 'a', title: 'Export' });

/** The panel button of the chat header (MC-1): the one «Hide panel» that says whether the panel is expanded. */
const headerToggle = (): HTMLElement => {
  const button = screen
    .getAllByRole('button', { name: /^(Open|Hide) panel$/ })
    .find((candidate) => candidate.hasAttribute('aria-expanded'));
  if (button === undefined) throw new Error('no panel button in the header');
  return button;
};

const panel = (): HTMLElement | null =>
  screen.queryByRole('complementary', { name: 'Panel' });

/** The pills of the panel, left to right — the pinned Overview first — each as «name» or «name (selected)». */
const pills = (inside: HTMLElement): string[] =>
  within(inside)
    .queryAllByRole('tab')
    .map(
      (tab) =>
        `${tab.textContent}${tab.getAttribute('aria-selected') === 'true' ? ' (selected)' : ''}`,
    );

/**
 * A view of the conversation from «+» of the panel. The menu is opened by the keyboard: in jsdom a pointer press on
 * its trigger does not open it.
 */
async function chooseView(
  user: ReturnType<typeof userEvent.setup>,
  name: string,
): Promise<void> {
  screen.getByRole('button', { name: 'Open conversation view' }).focus();
  await user.keyboard('{Enter}');
  await user.click(await screen.findByRole('menuitem', { name }));
}

/** GET /threads, /threads/:id and /threads/:id/history of the conversations; `views` is read at every request. */
function serveThreads(
  views: () => Record<string, ReturnType<typeof conversationView>>,
) {
  server.use(
    threadListHandler(() =>
      HttpResponse.json(
        threadList(Object.values(views()).map((view) => view.thread)),
      ),
    ),
    http.get(`${API}/api/threads/:id`, ({ params }) =>
      HttpResponse.json(views()[String(params['id'])]?.thread),
    ),
    http.get(`${API}/api/threads/:id/history`, ({ params, request }) => {
      const view = views()[String(params['id'])];
      const afterSeq = Number(
        new URL(request.url).searchParams.get('afterSeq'),
      );
      return HttpResponse.json(
        view === undefined
          ? undefined
          : {
              ...view,
              entries: view.entries.filter((entry) => entry.seq > afterSeq),
            },
      );
    }),
  );
}

type OwnDocument = Extract<Document, { access: 'owner' }>;

const document = (overrides: Partial<OwnDocument> = {}): OwnDocument => ({
  id: 7,
  access: 'owner',
  owner: { id: '00000000-0000-4000-8000-000000000001', name: 'Anna' },
  threadId: '00000000-0000-4000-8000-00000000000a',
  agentId: 'w1',
  title: 'Export failure report',
  description: 'Why the nightly export fails',
  report: true,
  version: 1,
  writer: 'Research',
  person: null,
  chars: 40,
  writing: false,
  updatedAt: fixtureTime(10),
  proposal: null,
  text: 'The cause is a database timeout.',
  proposalText: null,
  readOnly: false,
  ...overrides,
});

const LOG_READER_PAGE = agentPageView({
  agent: { agentId: 'a1', description: 'Log reader', threadId: 'a' },
  entries: [
    historyEntry({
      kind: 'task',
      seq: 1,
      content: { text: 'Read the night logs' },
    }),
  ],
});

/** The sub-agent's row in the Overview's «Agents». */
const AGENT_ROW = /^Log reader, Working/;

describe('feed-widgets / web - integration (jsdom + MSW)', () => {
  // chat-aui-model AC-04.1, AC-04.2, AC-05.1 (KD-3; TL-04; agent-run-card.md). Catches: a subagent block whose item does
  //   not open the agent's chat, a status that does not follow the agent's record without a reload, a block that reads
  //   the agent's steps, and a block that opens the panel.
  it("FR-03: the sub-agent's item follows its status live without reading its steps, and its name alone opens its chat as a panel tab", async () => {
    const subagent = (status: 'working' | 'completed') =>
      agentNode({
        agentId: 'a1',
        description: 'Log reader',
        status,
        createdAt: fixtureTime(2),
      });
    let agents = [subagent('working')];
    // The block stands at the call that started the subagent (chat-aui-model KD-3, KD-4).
    serveThreads(() => ({
      a: conversationView({
        thread: THREAD,
        entries: [
          historyEntry({
            kind: 'task',
            seq: 1,
            content: { text: 'Why does the export fail?' },
          }),
          historyEntry({
            kind: 'model_answer',
            seq: 2,
            content: {
              text: '',
              toolCalls: [
                {
                  callId: 'c1',
                  tool: 'start_agent',
                  server: null,
                  args: {},
                  state: 'done',
                  agentIds: ['a1'],
                },
              ],
            },
          }),
          historyEntry({
            kind: 'tool_result',
            seq: 3,
            content: {
              callId: 'c1',
              tool: 'start_agent',
              server: null,
              text: 'Started',
            },
          }),
        ],
        agents,
      }),
    }));
    let stepsRead = 0;
    server.use(
      http.get(`${API}/api/agents/a1/history`, () => {
        stepsRead += 1;
        return HttpResponse.json(LOG_READER_PAGE);
      }),
    );
    const live = createTestLiveSource();
    const user = userEvent.setup();
    renderWithRuntime({
      pathname: '/chat/a',
      media: DESKTOP,
      liveSource: live,
    });

    const block = await screen.findByRole('list', { name: 'One agent' });
    expect(within(block).getByRole('img', { name: 'Working' })).toBeVisible();

    // The agent's record changes: the item follows it without a reload
    agents = [subagent('completed')];
    live.emit('change', { threadId: 'a', kind: 'state' });
    expect(
      await within(block).findByRole('img', { name: 'Completed' }),
    ).toBeInTheDocument();
    expect(stepsRead).toBe(0);
    expect(panel()).toBeNull();

    await user.click(within(block).getByRole('button', { name: 'Log reader' }));
    const shown = await screen.findByRole('complementary', { name: 'Panel' });
    expect(pills(shown)).toEqual(['Overview', 'Log reader (selected)']);
    expect(
      await within(shown).findByText('Read the night logs'),
    ).toBeInTheDocument();
  });

  // AC-06.4, AC-05.7 (Invariant 1), then AC-04.1, AC-04.2 (KD-2, Flow 1). Catches: the panel opening by itself when a
  //   document card, a changed record or a waiting card arrives; «Open» of a document card that opens no tab, a second
  //   tab of the same document from the card or from «Documents».
  it('FR-04 / FR-06: new cards leave the panel shut; the document card opens its tab, and the card or the list select it again', async () => {
    const entries = [
      historyEntry({
        kind: 'task',
        seq: 1,
        content: { text: 'Why does the export fail?' },
      }),
      historyEntry({
        kind: 'model_answer',
        seq: 2,
        content: { text: 'Starting the research.' },
      }),
    ];
    let view = conversationView({ thread: THREAD, entries });
    serveThreads(() => ({ a: view }));
    const report = document();
    server.use(
      http.get(`${API}/api/threads/a/documents`, () =>
        HttpResponse.json({ documents: [report] }),
      ),
      http.get(`${API}/api/documents/7`, () => HttpResponse.json(report)),
    );
    const live = createTestLiveSource();
    const user = userEvent.setup();
    renderWithRuntime({
      pathname: '/chat/a',
      media: DESKTOP,
      liveSource: live,
    });
    await screen.findByText('Starting the research.');
    await waitFor(() =>
      expect(live.current()?.url).toBe(`${API}/api/events?watch=thread%3Aa`),
    );

    // The report with its document, a record the chat created and a decision of the chat arrive
    view = conversationView({
      thread: THREAD,
      entries: [
        ...entries,
        historyEntry({
          kind: 'child_report',
          seq: 3,
          content: {
            agentId: 'w1',
            description: 'Research',
            text: 'The cause is a database timeout.',
            document: { id: 7, title: 'Export failure report' },
          },
        }),
      ],
      focus: {
        recordId: fixtureId(60),
        action: 'created',
        at: fixtureTime(3),
      },
      decisions: [
        confirmation({
          decisionId: 'd1',
          agentId: 'root',
          description: 'Chat',
          createdAt: fixtureTime(4),
        }),
      ],
    });
    live.emit('ready', {});
    const open = await screen.findByRole('button', {
      name: 'Open “Export failure report” in panel',
    });
    expect(
      await screen.findByRole('region', { name: 'Waiting for your answer' }),
    ).toBeInTheDocument();
    expect(panel()).toBeNull();
    expect(screen.getByRole('button', { name: 'Open panel' })).toHaveAttribute(
      'aria-expanded',
      'false',
    );

    // The card opens: the panel opens on the document's new tab
    await user.click(open);
    const shown = await screen.findByRole('complementary', { name: 'Panel' });
    expect(pills(shown)).toEqual([
      'Overview',
      'Export failure report (selected)',
    ]);
    const body = within(shown).getByRole('tabpanel');
    expect(
      await within(body).findByRole('heading', {
        name: 'Export failure report',
      }),
    ).toBeInTheDocument();
    expect(
      within(body).getByText('The cause is a database timeout.'),
    ).toBeInTheDocument();

    // «Documents» from «+», then the same document from its list: the document's tab is selected, no second one
    await chooseView(user, 'Documents');
    expect(pills(shown)).toEqual([
      'Overview',
      'Export failure report',
      'Documents (selected)',
    ]);
    const list = await within(shown).findByRole('list', { name: 'Documents' });
    await user.click(
      within(list).getByRole('button', { name: /Export failure report/ }),
    );
    expect(pills(shown)).toEqual([
      'Overview',
      'Export failure report (selected)',
      'Documents',
    ]);

    // The card again, after another tab was chosen
    await user.click(within(shown).getByRole('tab', { name: 'Documents' }));
    await user.click(open);
    expect(pills(shown)).toEqual([
      'Overview',
      'Export failure report (selected)',
      'Documents',
    ]);
  });

  // AC-09.1, AC-04.3 (KD-4, KD-7; schedule-card.md). Catches: «Open» of a schedule card that opens the dialog instead
  //   of the tab, or two tabs of one schedule from the cards after its creation and its change.
  it('FR-09: «Open» of a schedule card shows its form as a panel tab; both cards of one schedule share it', async () => {
    const manage = (callId: string, action: string, seq: number) => [
      historyEntry({
        kind: 'model_answer',
        seq,
        content: {
          text: action === 'create' ? 'Created.' : 'Changed.',
          toolCalls: [
            {
              callId,
              tool: 'manage_schedule',
              server: null,
              args: { action },
              state: 'done',
            },
          ],
        },
      }),
      historyEntry({
        kind: 'tool_result',
        seq: seq + 1,
        content: {
          callId,
          tool: 'manage_schedule',
          server: null,
          args: { action },
          outcome: 'success',
          text: 'Schedule s-1: Payments summary',
        },
      }),
    ];
    serveThreads(() => ({
      a: conversationView({
        thread: THREAD,
        entries: [
          historyEntry({
            kind: 'task',
            seq: 1,
            content: { text: 'Summarise payments every morning' },
          }),
          ...manage('c1', 'create', 2),
          ...manage('c2', 'change', 4),
        ],
      }),
    }));
    server.use(
      http.get(`${API}/api/schedules/s-1`, () =>
        HttpResponse.json({
          id: 's-1',
          name: 'Payments summary',
          instruction: 'Collect the overnight errors',
          rule: { kind: 'daily', time: '09:00' },
          timeZone: 'Europe/Berlin',
          target: 'new_conversation',
          createdAt: '2030-01-04T10:00:00.000Z',
          agent: null,
          conversation: null,
          state: 'active',
          pausedBecause: null,
          nextRunAt: '2030-01-07T08:00:00.000Z',
          lastRun: null,
          access: 'read',
        }),
      ),
      http.post(`${API}/api/schedules/next-run`, () =>
        HttpResponse.json({ nextRunAt: '2030-01-07T08:00:00.000Z' }),
      ),
    );
    const user = userEvent.setup();
    renderWithRuntime({ pathname: '/chat/a', media: DESKTOP });

    const opens = await screen.findAllByRole('button', {
      name: /^Open the schedule/,
    });
    expect(opens).toHaveLength(2);
    await user.click(opens[0]);
    const shown = await screen.findByRole('complementary', { name: 'Panel' });
    expect(pills(shown)).toEqual(['Overview', 'Payments summary (selected)']);
    const body = within(shown).getByRole('tabpanel');
    expect(
      await within(body).findByRole('heading', { name: 'Payments summary' }),
    ).toBeInTheDocument();
    expect(
      within(body).getByRole('button', { name: 'Save' }),
    ).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).toBeNull();

    await user.click(opens[1]);
    expect(pills(shown)).toEqual(['Overview', 'Payments summary (selected)']);
  });

  // AC-08.1 – AC-08.3 (KD-3, Flow 1): the shell hands the store the conversation on screen. Catches: tabs lost after a
  //   reload, the selection back on the first tab, a hidden panel open again after a reload, tabs of A shown in B or
  //   gone on the way back to A.
  it('FR-08: each conversation keeps its tabs, the selected one and a hidden panel through a reload and a visit elsewhere', async () => {
    const other: ThreadSummary = threadSummary({ id: 'b', title: 'Payments' });
    serveThreads(() => ({
      a: conversationWithTurns(THREAD, [
        'Why does the export fail?',
        'Looking.',
      ]),
      b: conversationWithTurns(other, ['Sum up payments', 'Done.']),
    }));
    server.use(
      http.get(`${API}/api/threads/a/documents`, () =>
        HttpResponse.json({ documents: [document()] }),
      ),
    );
    const user = userEvent.setup();
    const reload = async (pathname: string, text: string) => {
      const view = renderWithRuntime({ pathname, media: DESKTOP });
      await screen.findByText(text);
      return view;
    };

    // Two tabs in A, the second selected; a reload brings both back with the second selected (AC-08.1)
    let view = await reload('/chat/a', 'Looking.');
    await user.click(screen.getByRole('button', { name: 'Open panel' }));
    await chooseView(user, 'Diagram');
    await chooseView(user, 'Documents');
    view.unmount();
    view = await reload('/chat/a', 'Looking.');
    const restored = await screen.findByRole('complementary', {
      name: 'Panel',
    });
    expect(pills(restored)).toEqual([
      'Overview',
      'Diagram',
      'Documents (selected)',
    ]);

    // Hidden in A; B has no tabs of A (AC-08.2)
    await user.click(headerToggle());
    view.setPathname('/chat/b');
    await screen.findByText('Done.');
    expect(panel()).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Open panel' }));
    const inB = await screen.findByRole('complementary', { name: 'Panel' });
    expect(pills(inB)).toEqual(['Overview (selected)']);
    await user.click(headerToggle());

    // Back in A and after a reload: still hidden, and opening it shows A's tabs (AC-08.2, AC-08.3)
    view.setPathname('/chat/a');
    await screen.findByText('Looking.');
    expect(panel()).toBeNull();
    view.unmount();
    await reload('/chat/a', 'Looking.');
    expect(panel()).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Open panel' }));
    const reopened = await screen.findByRole('complementary', {
      name: 'Panel',
    });
    expect(pills(reopened)).toEqual([
      'Overview',
      'Diagram',
      'Documents (selected)',
    ]);
  });

  // Catches: Overview not pinned first or closable, a widget that drops its items, a plan heading that opens no tab,
  //   and closing the last tab hiding the panel instead of going back to Overview.
  it('Overview: pinned first with the conversation widgets; the plan heading opens «Plan», closing it returns to Overview', async () => {
    serveThreads(() => ({
      a: conversationView({
        thread: THREAD,
        entries: [
          historyEntry({
            kind: 'task',
            seq: 1,
            content: { text: 'Why does the export fail?' },
          }),
          historyEntry({
            kind: 'model_answer',
            seq: 2,
            content: { text: 'Looking.' },
          }),
        ],
        agents: [
          agentNode({
            agentId: 'a1',
            description: 'Log reader',
            status: 'working',
            createdAt: fixtureTime(2),
          }),
        ],
      }),
    }));
    server.use(
      http.get(`${API}/api/agents/a1/history`, () =>
        HttpResponse.json(LOG_READER_PAGE),
      ),
      http.get(`${API}/api/agents/root/tasks`, () =>
        HttpResponse.json({
          tasks: [
            sessionTask({
              id: 1,
              subject: 'Read the logs',
              status: 'completed',
            }),
            sessionTask({ id: 2, subject: 'Find the cause' }),
          ],
          delegations: [],
        }),
      ),
      http.get(`${API}/api/threads/a/documents`, () =>
        HttpResponse.json({ documents: [document()] }),
      ),
    );
    const user = userEvent.setup();
    renderWithRuntime({ pathname: '/chat/a', media: DESKTOP });
    await screen.findByText('Looking.');

    await user.click(screen.getByRole('button', { name: 'Open panel' }));
    const shown = await screen.findByRole('complementary', { name: 'Panel' });
    expect(pills(shown)).toEqual(['Overview (selected)']);
    expect(
      within(shown).getByRole('tab', { name: 'Overview' }),
    ).not.toHaveAccessibleDescription();

    const body = within(shown).getByRole('tabpanel');
    expect(
      await within(body).findByRole('button', { name: AGENT_ROW }),
    ).toBeInTheDocument();
    expect(
      await within(body).findByRole('button', {
        name: /^Export failure report, /,
      }),
    ).toBeInTheDocument();
    const planHeading = await within(body).findByRole('button', {
      name: 'Plan, 1 of 2',
    });
    expect(within(body).getByText('Find the cause')).toBeInTheDocument();

    await user.click(planHeading);
    expect(pills(shown)).toEqual(['Overview', 'Plan (selected)']);
    const plan = within(shown).getByRole('tab', { name: 'Plan' });
    expect(plan).toHaveAccessibleDescription('Delete — close tab');

    plan.focus();
    await user.keyboard('{Delete}');
    expect(pills(shown)).toEqual(['Overview (selected)']);
    expect(panel()).toBe(shown);

    await user.click(
      await within(shown).findByRole('button', { name: AGENT_ROW }),
    );
    expect(pills(shown)).toEqual(['Overview', 'Log reader (selected)']);
    expect(
      await within(shown).findByText('Read the night logs'),
    ).toBeInTheDocument();
  });
});
