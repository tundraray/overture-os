// agent-platform / web Integration Test — Design Doc: docs/features/agent-platform/design-web.md (v1.1)
// File: agent-platform-web.int.test.tsx — Test Strategy, "Main Use Cases" UC-1..UC-4 and "Error and Edge Use Cases" UC-E1 (the five tested use cases)
// Generated: 2026-11-14 | Budget Used: 5 integration skeletons (design-mandated: Test Strategy marks exactly these five surfaces as tested;
//   over the 3-test default, within the 5-test ceiling — each names a defect no other test catches, see "Catches"), 0/2 E2E (L1 checklist instead)
// Test Type: Integration (Vitest + RTL + MSW 2, jsdom). all five cases are implemented.
//
// NOT covered here on purpose (design marks them L1, real browser only): UC-5 spend (AC-29.1, AC-29.2), UC-E2 agent not found
//   (AC-13.3, AC-21.2), UC-N1 accessibility and width (NFR-08), and the layout/animation checks of the L1 table.
//   Not tested at all: assistant-ui behaviour with the external store (spike S-1), EventSource reconnect internals, pure presentation.
//
// Harness (src/test/): renderWithRuntime(options) from '@/test/render-with-runtime' mounts ChatRuntimeProvider + ChatShell with mocked
//   next/navigation (controlled pathname, router spy). MSW server from '@/test/msw-server' (onUnhandledRequest: 'error').
//   Page address in tests: jsdom url 'http://api.test' (vitest.config.ts); relative `/api/...` requests resolve against it. TZ = 'Europe/Berlin'.
//   The implementation tasks rewrite the harness: the AI SDK fixtures (sseFromChunks, historyMessages) go away; the fixtures
//   for ConversationView, AgentPageView, AgentNode, Confirmation and the `/api/events` frames come with the tasks.
// Mock boundary: network (MSW) and the event source injected into LiveStore (jsdom has no EventSource; the test supplies its own source and
//   pushes `ready`, `tree` and `delta` frames through it) + next/navigation. LiveStore, FeedStore, toFeed, useFeedRuntime, the shell,
//   assistant-ui and every component — real. Do NOT mock features/shell/*, features/chat/threads-api-client.ts, @assistant-ui/* or the stores.
//   Contracts: docs/features/agent-platform/design-chat.md (ConversationView, AgentPageView, AgentNode, Confirmation, history `afterSeq`).
import {
  DecisionRequestSchema,
  SendMessageRequestSchema,
  AGENTS_BRIEF_CONFIRMATION,
  type AgentListPage,
  type AgentPageView,
  type Confirmation,
  type ConversationView,
  type DecisionRequest,
  type DecisionResponse,
  type InterruptResponse,
  type RestartResponse,
  type SendMessageRequest,
  type SendMessageResponse,
  type StopResponse,
  type ThreadSummary,
} from '@overture-os/contracts';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import {
  agentListPage,
  agentNode,
  agentPageView,
  confirmation,
  conversationView,
  deferred,
  fixtureTime,
  historyEntry,
  pendingMessage,
  threadList,
  threadSummary,
  DEEP_AGENT_NAME,
  deepAgentOrigin,
  deepAgentRunView,
  type Deferred,
} from '@/test/fixtures';
import { createTestLiveSource, type TestLiveSource } from '@/test/live-source';
import { server } from '@/test/msw-server';
import { renderWithRuntime } from '@/test/render-with-runtime';

const API = 'http://api.test';
const THREAD = threadSummary({ id: 'a', title: 'Export' });
/** The stream once the shell watches conversation `a` (KD-2). */
const WATCH_A = `${API}/api/events?watch=thread%3Aa`;

afterEach(() => {
  vi.useRealTimers();
});

// ---------------------------------------------------------------------------------------------------
// Local helpers: the emulated server of conversation `a` and a readable picture of the feed.

type ConversationServer = {
  /** What the server holds now; a history read answers the entries after its `afterSeq` and the rest as is. */
  view: ConversationView;
  /** `afterSeq` of every history read, in request order. */
  afterSeqs: number[];
  /** History reads answered so far. */
  served: number;
  /** Holds the next history read until the test resolves it. */
  holdNextRead: () => Deferred<void>;
};

/** Given: GET /threads, /threads/a and /threads/a/history answer from one server-side state. */
function serveConversation(
  thread: ThreadSummary,
  view: ConversationView,
): ConversationServer {
  let hold: Deferred<void> | null = null;
  const state: ConversationServer = {
    view,
    afterSeqs: [],
    served: 0,
    holdNextRead: () => {
      const gate = deferred();
      hold = gate;
      return gate;
    },
  };
  server.use(
    http.get(`${API}/api/threads`, () =>
      HttpResponse.json(threadList([thread])),
    ),
    http.get(`${API}/api/threads/${thread.id}`, () =>
      HttpResponse.json(thread),
    ),
    http.get(`${API}/api/threads/${thread.id}/history`, async ({ request }) => {
      const afterSeq = Number(
        new URL(request.url).searchParams.get('afterSeq'),
      );
      state.afterSeqs.push(afterSeq);
      const gate = hold;
      hold = null;
      if (gate !== null) await gate.promise;
      const body: ConversationView = {
        ...state.view,
        entries: state.view.entries.filter((entry) => entry.seq > afterSeq),
      };
      state.served += 1;
      return HttpResponse.json(body);
    }),
  );
  return state;
}

/** Given: `/chat/a` is open, its first read is on screen and the stream watches it. */
async function openConversation(
  firstText: string,
): Promise<{ live: TestLiveSource; container: HTMLElement }> {
  const live = createTestLiveSource();
  const { container } = renderWithRuntime({
    pathname: '/chat/a',
    liveSource: live,
  });
  await screen.findByText(firstText);
  await waitFor(() => expect(live.current()?.url).toBe(WATCH_A));
  return { live, container };
}

const text = (element: Element | null): string =>
  (element?.textContent ?? '').replace(/\s+/g, ' ').trim();

/** `element` without the descendants matching `selector`, as text. */
function textWithout(element: Element | null, selector: string): string {
  if (element === null) return '';
  const copy = element.cloneNode(true);
  if (!(copy instanceof Element)) return '';
  for (const node of copy.querySelectorAll(selector)) node.remove();
  return text(copy);
}

const FEED_ITEM =
  '[data-slot="aui_user-message-root"], [data-slot="aui_assistant-message-root"], [data-slot="aui_feed-part"]';

/** One feed item as a line: who speaks and what, or which card with its accessible name and state. */
function describeFeedItem(item: HTMLElement): string {
  if (item.dataset.slot === 'aui_user-message-root') {
    return `You: ${text(item.querySelector('.aui-user-message-content'))}`;
  }
  if (item.dataset.slot === 'aui_assistant-message-root') {
    const answer = textWithout(
      item.querySelector('[data-slot="aui_assistant-message-content"]'),
      '[data-slot="aui_message-source"], [data-slot="tool-group-root"]',
    );
    const tools = item.querySelector('[data-slot="tool-group-trigger-label"]');
    return tools === null
      ? `Answer: ${answer}`
      : `Answer: ${answer} · ${text(tools)}`;
  }
  const run = item.querySelector('[data-slot="run-card"]');
  if (run !== null) {
    const steps = Array.from(run.querySelectorAll('li a'), (step) =>
      step.getAttribute('aria-label'),
    );
    return `Run: ${run.getAttribute('aria-label')}${steps.length === 0 ? '' : ` — ${steps.join('; ')}`}`;
  }
  const decision = item.querySelector('[data-slot="decision-card"]');
  if (decision !== null) {
    return `Decision: ${decision.getAttribute('aria-label')} (${decision.getAttribute('data-state')})`;
  }
  const report = item.querySelector('[data-slot="agent-report"]');
  if (report !== null) return `${report.getAttribute('aria-label')}`;
  const event = item.querySelector('[data-slot="agent-status-event"]');
  if (event !== null)
    return `Event: ${textWithout(event, 'time, [aria-hidden]')}`;
  return `? ${text(item)}`;
}

/** The feed of the open screen, top to bottom. */
function feedItems(): string[] {
  const group = document.querySelector('[data-slot="aui_message-group"]');
  if (group === null) return [];
  return Array.from(
    group.querySelectorAll<HTMLElement>(FEED_ITEM),
    describeFeedItem,
  );
}

const tray = (): HTMLElement | null =>
  screen.queryByRole('region', { name: 'Waiting for delivery' });

/**
 * Records every DOM state in which `message` is not shown exactly once across the tray and the feed
 * (invariant 3: an accepted message is never missing and never drawn twice).
 */
function trackOnePlace(container: HTMLElement, message: string): string[] {
  const breaches: string[] = [];
  const check = () => {
    const box = tray();
    const inTray =
      box === null
        ? 0
        : Array.from(box.querySelectorAll('li')).filter((li) =>
            text(li).includes(message),
          ).length;
    const inFeed = feedItems().filter(
      (item) => item === `You: ${message}`,
    ).length;
    if (inTray + inFeed !== 1) breaches.push(`tray ${inTray}, feed ${inFeed}`);
  };
  check();
  const observer = new MutationObserver(check);
  observer.observe(container, {
    subtree: true,
    childList: true,
    characterData: true,
  });
  onTestFinished(() => observer.disconnect());
  return breaches;
}

/** Every phrase the shell's single polite live region speaks from now on, in order (MC-25). */
function trackAnnouncements(): string[] {
  const region = document.querySelector(
    'div[role="status"][aria-live="polite"]',
  );
  if (region === null) throw new Error('the shell announcer is not rendered');
  const spoken: string[] = [];
  const observer = new MutationObserver((records) => {
    for (const record of records) {
      for (const node of record.addedNodes) {
        const said = text(node instanceof Element ? node : null);
        if (said !== '') spoken.push(said);
      }
    }
  });
  observer.observe(region, { childList: true });
  onTestFinished(() => observer.disconnect());
  return spoken;
}

const CONNECTION_LINE = 'No connection to the server. Reconnecting…';

// ---------------------------------------------------------------------------------------------------
// Local helpers of the agent screens: the emulated agent API and readable pictures of the tree and the header.

type AgentServer = {
  /** What GET /agents answers now. */
  list: AgentListPage;
  /** What GET /agents/:agentId/history holds now, by agent. */
  pages: Record<string, AgentPageView>;
  /** `afterSeq` of every history read, by agent, in request order. */
  afterSeqs: Record<string, number[]>;
};

/** Given: GET /threads, GET /agents and GET /agents/:agentId/history answer from one server-side state. */
function serveAgents(
  threads: ThreadSummary[],
  list: AgentListPage,
  pages: Record<string, AgentPageView>,
): AgentServer {
  const state: AgentServer = { list, pages, afterSeqs: {} };
  server.use(
    http.get(`${API}/api/threads`, () =>
      HttpResponse.json(threadList(threads)),
    ),
    http.get(`${API}/api/agents`, () => HttpResponse.json(state.list)),
    http.get(`${API}/api/agents/:agentId/history`, ({ request, params }) => {
      const agentId = String(params['agentId']);
      const afterSeq = Number(
        new URL(request.url).searchParams.get('afterSeq'),
      );
      state.afterSeqs[agentId] = [
        ...(state.afterSeqs[agentId] ?? []),
        afterSeq,
      ];
      const page = state.pages[agentId];
      if (page === undefined) {
        return HttpResponse.json(
          {
            statusCode: 404,
            message: 'Agent not found',
            errorCode: 'AGENT_NOT_FOUND',
          },
          { status: 404 },
        );
      }
      return HttpResponse.json({
        ...page,
        entries: page.entries.filter((entry) => entry.seq > afterSeq),
      });
    }),
  );
  return state;
}

/** The agent tree, top to bottom: each row as «task: status» (the status icon's accessible name). */
function treeRows(): string[] {
  return Array.from(
    document.querySelectorAll<HTMLElement>('[data-agent-row]'),
    (row) => {
      const status =
        row
          .querySelector('[data-slot="agent-status"][role="img"]')
          ?.getAttribute('aria-label') ?? '?';
      return `${text(row.querySelector('[data-agent-link]'))}: ${status}`;
    },
  );
}

/** The agent page's header (AV-01): the `h1` and its neighbours, the status label and the control button. */
function agentHeader(): HTMLElement {
  const header = screen.getByRole('heading', { level: 1 }).parentElement;
  if (header === null) throw new Error('the agent header is not rendered');
  return header;
}

describe('Agent platform web: the conversation feed, live and after a re-read (UC-1)', () => {
  // AC: AC-24.1 "Given a deep-research workflow runs in the conversation, when the employee looks at the conversation, then they see the agents the
  //   coordinator called and their statuses, and the picture updates without a reload."
  // AC: AC-22.2 "Given an agent is working, when the employee looks at its history, then new entries appear without a reload."
  // AC: DC-1 (design-web) "The feed after a re-read with afterSeq matches the feed built live: entries are neither repeated nor lost."
  // Behavior: open /chat/a (view: chat answer, an MCP tool call with its result, a confirmed brief, a deep agent run with two steps)
  //   → the event source delivers `ready`, then `delta` parts, then a `tree` note whose re-read (afterSeq = last seq) adds a third step
  //   and a report → the draft text is shown until its history entry arrives and is replaced by it; the run card sits under the
  //   brief card with three steps and their statuses; the report is last; no entry appears twice
  // Catches: toFeed places a decision or a run card by the wrong rule (KD-3), or a re-read with afterSeq duplicates or drops entries
  //   (invariant 2), or the draft is left next to the entry that replaced it
  // Verification items:
  // - draft visible before its history entry exists, gone (not duplicated) after the re-read that brings the entry
  // - run card is placed directly under the brief card (CV-01), with 3 steps in order, each named by its subagent
  //   (`origin.subagent`, custom-agents AC-27.1), with its task and status
  // - `GET history` after the `tree` note carries afterSeq equal to the last seq of the first load
  // - the successful start_agent / start_deep_agent tool call is not drawn (the run card replaces it, MC-23)
  // @category: core-functionality
  // @dependency: LiveStore (injected event source), FeedStore, toFeed, useFeedRuntime, threadsApiClient, Thread, AssistantMessage, RunCard, MSW
  // @complexity: high
  it('AC-24.1 / AC-22.2 / DC-1: live draft is replaced by its history entry, the run card sits under its brief with three steps, and the re-read repeats no entry', async () => {
    // Arrange: a chat answer with an MCP call and its result, a confirmed brief, a deep agent run with two steps
    const briefArgs = {
      deepAgent: DEEP_AGENT_NAME,
      question: 'Why does the export fail?',
      boundaries: 'Only logs for the week',
      result: 'Short report',
    };
    const brief = confirmation({
      decisionId: 'd-brief',
      agentId: 'root',
      description: 'Chat',
      kind: AGENTS_BRIEF_CONFIRMATION,
      tool: 'start_deep_agent',
      server: null,
      args: briefArgs,
      content: briefArgs,
      status: 'resolved',
      resolution: { approve: true, args: briefArgs },
      createdAt: fixtureTime(4),
      resolvedAt: fixtureTime(4.5),
    });
    // Each step carries the subagent it runs as (custom-agents KD-7): the card names steps by it.
    const step = (
      agentId: string,
      subagent: string,
      description: string,
      status: 'working' | 'completed',
      at: number,
    ) =>
      agentNode({
        agentId,
        parentId: 'w1',
        depth: 2,
        origin: { ...deepAgentOrigin(), subagent },
        description,
        status,
        createdAt: fixtureTime(at),
      });
    const run = (
      status: 'working' | 'completed',
      steps: ReturnType<typeof step>[],
    ) =>
      agentNode({
        agentId: 'w1',
        name: 'Research',
        origin: deepAgentOrigin(),
        description: 'Research',
        status,
        createdAt: fixtureTime(5),
        children: steps,
      });
    const firstEntries = [
      historyEntry({
        kind: 'task',
        seq: 1,
        content: { text: 'Find out why the nightly export fails' },
      }),
      historyEntry({
        kind: 'model_answer',
        seq: 2,
        content: {
          text: 'Looking at the logs.',
          toolCalls: [
            {
              callId: 'c1',
              tool: 'search',
              server: 'logs',
              args: { query: 'errors' },
              state: 'done',
            },
          ],
        },
      }),
      historyEntry({
        kind: 'tool_result',
        seq: 3,
        content: {
          callId: 'c1',
          tool: 'search',
          server: 'logs',
          text: 'Three errors',
        },
      }),
      historyEntry({
        kind: 'model_answer',
        seq: 4,
        content: {
          text: 'Preparing a brief.',
          toolCalls: [
            {
              callId: 'c2',
              tool: 'start_deep_agent',
              server: null,
              args: briefArgs,
              state: 'done',
            },
          ],
        },
      }),
      historyEntry({
        kind: 'tool_result',
        seq: 5,
        content: {
          callId: 'c2',
          tool: 'start_deep_agent',
          server: null,
          args: briefArgs,
          text: 'Started',
        },
      }),
    ];
    const conversation = serveConversation(
      THREAD,
      conversationView({
        thread: THREAD,
        chat: {
          status: 'working',
          failureReason: null,
          rootAgentId: 'root',
          model: 'claude-haiku-4-5',
        },
        entries: firstEntries,
        decisions: [brief],
        agents: [
          run('working', [
            step('s1', 'Logs', 'Log search', 'completed', 5.1),
            step('s2', 'Analysis', 'Error analysis', 'working', 5.2),
          ]),
        ],
      }),
    );
    // The card reads the run's view (custom-agents KD-7); the whole team is called, so no «not called» rows.
    const team = ['Logs', 'Analysis', 'Summary'].map((name) => ({
      name,
      maxRuns: 1,
      final: name === 'Summary',
    }));
    server.use(
      http.get(`${API}/api/agents/w1/run`, () =>
        HttpResponse.json(
          deepAgentRunView({ deepAgent: run('working', []), team }),
        ),
      ),
    );
    const { live } = await openConversation('Looking at the logs.');

    // Act: `ready` re-reads from the last seq; the root's answer streams in as `delta` parts
    live.emit('ready', {});
    await waitFor(() => expect(conversation.served).toBe(2));
    const draftHead = 'Started the research, ';
    live.emit('delta', { agentId: 'root', offset: 0, text: draftHead });
    live.emit('delta', {
      agentId: 'root',
      offset: draftHead.length,
      text: 'waiting for the report.',
    });

    // Assert (live): the draft is last; the run card stands right under its brief; the start call is not drawn (MC-23)
    const head = [
      'You: Find out why the nightly export fails',
      'Answer: Looking at the logs. · 1 tool call',
      'Answer: Preparing a brief.',
      'Decision: Brief: Why does the export fail? (approved)',
    ];
    await waitFor(() =>
      expect(feedItems()).toEqual([
        ...head,
        'Run: Research: Working — Logs, Log search, Completed; Analysis, Error analysis, Working',
        'Answer: Started the research, waiting for the report.',
      ]),
    );

    // Act: the server stores the answer, a third step and the report; a `tree` note re-reads
    conversation.view = {
      ...conversation.view,
      chat: { ...conversation.view.chat, status: 'idle' },
      entries: [
        ...firstEntries,
        historyEntry({
          kind: 'model_answer',
          seq: 6,
          content: {
            text: 'Started the research, waiting for the report.',
            toolCalls: [],
          },
        }),
        historyEntry({
          kind: 'child_report',
          seq: 7,
          content: {
            agentId: 'w1',
            description: 'Research',
            status: 'completed',
            text: 'The cause is a database timeout.',
            toolCalls: 3,
            durationMs: 42000,
          },
        }),
      ],
      agents: [
        run('completed', [
          step('s1', 'Logs', 'Log search', 'completed', 5.1),
          step('s2', 'Analysis', 'Error analysis', 'completed', 5.2),
          step('s3', 'Summary', 'Summary of findings', 'completed', 5.3),
        ]),
      ],
    };
    live.emit('change', { threadId: 'a', kind: 'state' });

    // Assert (after the re-read): the draft gave way to its entry, three steps with new statuses, the report last, no repeats
    await waitFor(() =>
      expect(feedItems()).toEqual([
        ...head,
        'Run: Research: Completed — Logs, Log search, Completed; Analysis, Error analysis, Completed; Summary, Summary of findings, Completed',
        'Answer: Started the research, waiting for the report.',
        'Report: Research',
      ]),
    );
    expect(conversation.afterSeqs).toEqual([0, 5, 5]);
  });
});

describe('Agent platform web: the queue tray and "Interrupt" (UC-2)', () => {
  // AC: AC-23.1 "Given an agent is open, when the employee sends a message, then it shows as waiting until delivery and is delivered per FR-07."
  // AC: AC-16.1 "Given the chat is answering, when the employee sends a new message, then it is accepted, shows in the conversation as waiting and is taken by the chat at the nearest boundary (FR-07)."
  // AC: AC-16.2 "Given the chat is answering, when the employee interrupts the answer, then the chat stops the current operation per FR-08."
  // AC: DC-2 (design-web) "A message the server accepted shows at once — at the end of the feed or in the tray; one not accepted returns to the field with the MC-27 line."
  // Behavior: /chat/a with chat status `working`
  //   → send message 1: POST messages answers 202 → the composer clears, the message stands in the tray; the re-read now has it in history
  //     → the tray is empty, the message is in the feed at its delivery place
  //   → type text 2 and press "Interrupt": POST interrupt carries no body → the text stays in the field, focus in the field;
  //     the re-read adds the interrupt event → the text is neither in the feed nor in the tray
  //   → send message 3: POST messages answers 500 → the text is back in the field with the MC-27 line, nothing in the tray
  // Catches: an accepted message not visible between the 202 and the re-read (silent pause), a tray entry that outlives its delivery
  //   or duplicates a `pending` record that the feed already draws (invariant 3), an interrupt that sends or clears the typed text,
  //   a rejected message that is kept in the tray or loses the user's text
  // Verification items:
  // - "Send" stays enabled while the chat is `working` (no isRunning passed to assistant-ui, KD-1)
  // - tray entry removed only when the same messageId shows up in the feed (invariant 3)
  // - after the 500 the field holds the original text and the line «Couldn't send the message. Try again.» is shown
  // @category: core-functionality
  // @dependency: FeedStore (optimistic entries), toFeed, QueueTray, InterruptButton, Composer, threadsApiClient, MSW
  // @complexity: high
  it('AC-23.1 / AC-16.1 / AC-16.2 / DC-2: an accepted message stands in the tray then in the feed; "Interrupt" sends no text and keeps the field; a 500 returns the text with MC-27', async () => {
    // Arrange: the chat is `working`; the first message is accepted, the next one fails with 500
    const firstEntries = [
      historyEntry({
        kind: 'task',
        seq: 1,
        content: { text: 'Build a sales report' },
      }),
      historyEntry({
        kind: 'model_answer',
        seq: 2,
        content: { text: 'Starting.', toolCalls: [] },
      }),
    ];
    const conversation = serveConversation(
      THREAD,
      conversationView({
        thread: THREAD,
        chat: {
          status: 'working',
          failureReason: null,
          rootAgentId: 'root',
          model: 'claude-haiku-4-5',
        },
        entries: firstEntries,
      }),
    );
    const queued = 'Add the quarter totals';
    const typed = 'Enough, make it shorter';
    const refused = 'One more question';
    const sendBodies: SendMessageRequest[] = [];
    const interruptBodies: string[] = [];
    server.use(
      http.post(`${API}/api/threads/a/messages`, async ({ request }) => {
        const body = SendMessageRequestSchema.parse(await request.json());
        sendBodies.push(body);
        if (body.text !== queued) {
          return HttpResponse.json(
            { statusCode: 500, message: 'Internal server error' },
            { status: 500 },
          );
        }
        conversation.view = {
          ...conversation.view,
          pending: [
            pendingMessage({
              messageId: 'm1',
              text: queued,
              createdAt: fixtureTime(3),
            }),
          ],
        };
        return HttpResponse.json(
          { messageId: 'm1' } satisfies SendMessageResponse,
          { status: 202 },
        );
      }),
      http.post(`${API}/api/threads/a/interrupt`, async ({ request }) => {
        interruptBodies.push(await request.text());
        conversation.view = {
          ...conversation.view,
          entries: [
            ...conversation.view.entries,
            historyEntry({
              kind: 'event',
              seq: 4,
              content: { event: 'interrupted', reason: null },
            }),
          ],
        };
        return HttpResponse.json({
          outcome: 'interrupted',
        } satisfies InterruptResponse);
      }),
    );
    const user = userEvent.setup();
    const { live, container } = await openConversation('Starting.');
    const composer = screen.getByRole('textbox', { name: 'Message' });

    // Act 1: send to the busy chat; the re-read after the 202 is held
    const afterAccept = conversation.holdNextRead();
    await user.type(composer, queued);
    const send = screen.getByRole('button', { name: 'Send' });
    expect(send).toBeEnabled(); // KD-1: no isRunning — sending stays open while the chat works
    await user.click(send);

    // Assert 1a: accepted → the field is empty and the message stands in the tray before any re-read
    const queueTray = await screen.findByRole('region', {
      name: 'Waiting for delivery',
    });
    expect(
      within(queueTray).getByText('Waiting for delivery · 1'),
    ).toBeInTheDocument();
    expect(within(queueTray).getByText(queued)).toBeInTheDocument();
    expect(composer).toHaveValue('');
    expect(sendBodies).toEqual([{ text: queued, sendKey: expect.any(String) }]);
    const breaches = trackOnePlace(container, queued);

    // Act 1b: the re-read brings it as `pending`; then it is delivered and a `tree` note re-reads
    afterAccept.resolve();
    await waitFor(() => expect(conversation.served).toBe(2));
    conversation.view = {
      ...conversation.view,
      entries: [
        ...firstEntries,
        historyEntry({
          kind: 'user_message',
          seq: 3,
          content: { text: queued },
        }),
      ],
      pending: [],
    };
    live.emit('change', { threadId: 'a', kind: 'state' });

    // Assert 1b: the tray is empty and the message is in the feed at its place; never missing, never twice
    await waitFor(() => expect(tray()).toBeNull());
    expect(feedItems()).toEqual([
      'You: Build a sales report',
      'Answer: Starting.',
      `You: ${queued}`,
    ]);
    expect(breaches).toEqual([]);

    // Act 2: «Interrupt» with text in the field: the button keeps its name and takes no text along
    await user.type(composer, typed);
    await user.click(screen.getByRole('button', { name: 'Interrupt' }));

    // Assert 2: the request has no body; the re-read adds the event; the text stays in the focused field only
    await waitFor(() =>
      expect(feedItems()).toEqual([
        'You: Build a sales report',
        'Answer: Starting.',
        `You: ${queued}`,
        'Event: Interrupted by you',
      ]),
    );
    expect(interruptBodies).toEqual(['']);
    expect(tray()).toBeNull();
    expect(composer).toHaveValue(typed);
    expect(composer).toHaveFocus();

    // Act 3: the server refuses the next message
    await user.clear(composer);
    await user.type(composer, refused);
    await user.click(screen.getByRole('button', { name: 'Send' }));

    // Assert 3: the text is back in the field with MC-27; nothing in the tray or the feed
    expect(
      await screen.findByText("Couldn't send the message. Try again."),
    ).toBeInTheDocument();
    expect(composer).toHaveValue(refused);
    expect(tray()).toBeNull();
    expect(feedItems()).not.toContain(`You: ${refused}`);
    expect(sendBodies).toEqual([
      { text: queued, sendKey: expect.any(String) },
      { text: refused, sendKey: expect.any(String) },
    ]);
    expect(conversation.afterSeqs).toEqual([0, 2, 2, 3]);
  });
});

describe('Agent platform web: the decision card (UC-3)', () => {
  // AC: AC-24.2 "Given an action request or a brief waits in the conversation, when the employee decides it in the conversation, then the outcome matches AC-12.3, AC-12.4 or AC-28.2, AC-28.3."
  // AC: AC-28.2 "Given a brief waits, when the employee approves it, editing the text included, then one workflow starts, and its agents get the approved brief but not the conversation history."
  // AC: AC-28.3 "Given a brief waits, when the employee declines, then the workflow does not start, and the chat gets the result «rejected by the user» (as AC-12.4)."
  // Behavior: /chat/a with an open brief and an open mutating-action request of a background agent
  //   → edit the brief question and press "Run with edits": POST decisions carries approve, the `deepAgent` from the Confirmation
  //     unchanged and the three brief fields with the edited question → the card shows «Brief approved» (MC-21), focus is on the card
  //   → press "Reject" on the action request, the first POST fails with a network error → the card returns to waiting with the MC-19
  //     error line (role="alert") → repeat the same button: the card shows «Rejected»
  // Catches: the brief decision sent without `deepAgent` or with the original instead of the edited text (the deep agent would start from
  //   the wrong brief), a failed decision that leaves the card stuck in sending or loses the retry button
  // Verification items:
  // - request body of the brief decision: approve true, deepAgent as in the Confirmation, question = edited value
  // - the focus moves to the card container after the outcome
  // - the error line of the failed decision is announced inside the card; the retry button is the same control
  // @category: core-functionality
  // @dependency: FeedStore.decide, toFeed (decisions placement), DecisionCard, threadsApiClient, MSW
  // @complexity: medium
  it('AC-24.2 / AC-28.2 / AC-28.3: an edited brief is sent with its deep agent and the card confirms; a failed decline shows MC-19 and the retry gives "Rejected"', async () => {
    // Arrange: the clock is on the fixture day, so outcome times read «HH:MM» (FIXTURE_TIME 10:00Z = 11:00 Berlin)
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-10-28T12:00:00+01:00'));
    const briefArgs = {
      deepAgent: DEEP_AGENT_NAME,
      question: 'Why does the export fail?',
      boundaries: 'Only logs for the week',
      result: 'Short report',
    };
    const brief = confirmation({
      decisionId: 'd-brief',
      agentId: 'root',
      description: 'Chat',
      kind: AGENTS_BRIEF_CONFIRMATION,
      tool: 'start_deep_agent',
      server: null,
      args: briefArgs,
      content: briefArgs,
      createdAt: fixtureTime(3),
    });
    const ticket = confirmation({
      decisionId: 'd-ticket',
      agentId: 'a1',
      description: 'Ticket review',
      tool: 'create_ticket',
      server: 'backoffice',
      args: { title: 'Export failure', urgent: true },
      content: { title: 'Export failure' },
      toolTitle: 'Create ticket',
      argLabels: { title: 'Title' },
      createdAt: fixtureTime(4),
    });
    const conversation = serveConversation(
      THREAD,
      conversationView({
        thread: THREAD,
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
            content: { text: 'Find out why the nightly export fails' },
          }),
          historyEntry({
            kind: 'model_answer',
            seq: 2,
            content: {
              text: 'I propose a brief.',
              toolCalls: [
                {
                  callId: 'c1',
                  tool: 'start_deep_agent',
                  server: null,
                  args: briefArgs,
                  state: 'awaiting_confirmation',
                },
              ],
            },
          }),
        ],
        decisions: [brief, ticket],
      }),
    );
    const resolvedAt: Record<string, string> = {
      'd-brief': fixtureTime(60),
      'd-ticket': fixtureTime(120),
    };
    const decisionBodies: { decisionId: string; body: DecisionRequest }[] = [];
    let ticketFailures = 1;
    server.use(
      http.post(
        `${API}/api/decisions/:decisionId`,
        async ({ request, params }) => {
          const decisionId = String(params['decisionId']);
          const body = DecisionRequestSchema.parse(await request.json());
          decisionBodies.push({ decisionId, body });
          if (decisionId === 'd-ticket' && ticketFailures > 0) {
            ticketFailures -= 1;
            return HttpResponse.error();
          }
          conversation.view = {
            ...conversation.view,
            decisions: conversation.view.decisions.map(
              (decision): Confirmation =>
                decision.decisionId !== decisionId
                  ? decision
                  : {
                      ...decision,
                      status: 'resolved',
                      resolution: {
                        approve: body.approve,
                        args: body.args ?? decision.args,
                      },
                      resolvedAt: resolvedAt[decisionId] ?? null,
                    },
            ),
          };
          return HttpResponse.json({
            outcome: 'resolved',
          } satisfies DecisionResponse);
        },
      ),
    );
    const user = userEvent.setup();
    const { container } = await openConversation('I propose a brief.');
    const cardOf = (decisionId: string): HTMLElement => {
      const card = container.querySelector<HTMLElement>(
        `[data-decision-id="${decisionId}"]`,
      );
      if (card === null)
        throw new Error(`decision card ${decisionId} is not rendered`);
      return card;
    };

    // Act 1: edit the brief question and launch with the edits
    const briefCard = await screen.findByRole('group', {
      name: 'Brief: Why does the export fail?',
    });
    await user.click(within(briefCard).getByRole('button', { name: 'Edit' }));
    const question = within(briefCard).getByRole('textbox', {
      name: 'Question',
    });
    await user.clear(question);
    await user.type(question, 'Why does the nightly export fail?');
    await user.click(
      within(briefCard).getByRole('button', { name: 'Run with edits' }),
    );

    // Assert 1: approve with the deep agent unchanged and the edited question; the card confirms and takes focus
    await waitFor(() =>
      expect(
        within(cardOf('d-brief')).getByText('Brief approved · 11:01'),
      ).toBeInTheDocument(),
    );
    expect(decisionBodies).toEqual([
      {
        decisionId: 'd-brief',
        body: {
          approve: true,
          args: {
            deepAgent: DEEP_AGENT_NAME,
            question: 'Why does the nightly export fail?',
            boundaries: 'Only logs for the week',
            result: 'Short report',
          },
        },
      },
    ]);
    expect(
      within(cardOf('d-brief')).getByText('Why does the nightly export fail?'),
    ).toBeInTheDocument();
    await waitFor(() => expect(cardOf('d-brief')).toHaveFocus());

    // Act 2: decline the background agent's request; the first POST is lost
    const ticketCard = screen.getByRole('group', {
      name: 'Decision needed: Create ticket',
    });
    expect(ticketCard).toHaveTextContent('Agent “Ticket review” wants to run:');
    // The action reads as the tool's title over «name · server», its arguments as rows «label — value»
    // (the schema title, or the key as is); the exact JSON opens only by its disclosure, focus stays on it
    expect(ticketCard).toHaveTextContent('create_ticket · backoffice');
    const ticketArgs = within(ticketCard).getByRole('region', {
      name: 'Arguments',
    });
    expect(
      [...ticketArgs.querySelectorAll('dt')].map(
        (term) =>
          `${term.textContent} — ${term.nextElementSibling?.textContent}`,
      ),
    ).toEqual(['Title — Export failure', 'urgent — yes']);
    expect(ticketArgs).not.toHaveTextContent('{');
    const showJson = within(ticketArgs).getByRole('button', {
      name: 'Show as JSON',
    });
    expect(showJson).toHaveAttribute('aria-expanded', 'false');
    await user.click(showJson);
    expect(within(ticketArgs).getByRole('button', { name: 'Hide JSON' })).toBe(
      showJson,
    );
    expect(showJson).toHaveAttribute('aria-expanded', 'true');
    expect(showJson).toHaveFocus();
    expect(
      within(ticketArgs).getByRole('region', { name: 'JSON' }),
    ).toHaveTextContent('"urgent": true');
    const reject = within(ticketCard).getByRole('button', {
      name: 'Reject',
    });
    await user.click(reject);

    // Assert 2: back to waiting with the MC-19 error line inside the card; the same button retries
    expect(await within(ticketCard).findByRole('alert')).toHaveTextContent(
      "Couldn't send the decision. Try again.",
    );
    expect(ticketCard).toHaveAttribute('data-state', 'open');
    expect(within(ticketCard).getByText('Waiting for you')).toBeInTheDocument();
    expect(within(ticketCard).getByRole('button', { name: 'Reject' })).toBe(
      reject,
    );
    expect(reject).toBeEnabled();
    expect(reject).not.toHaveAttribute('aria-busy');

    // Act 3: the same button again
    await user.click(reject);

    // Assert 3: «Rejected», the error line is gone, focus on the card
    await waitFor(() =>
      expect(
        within(cardOf('d-ticket')).getByText('Rejected · 11:02'),
      ).toBeInTheDocument(),
    );
    expect(within(cardOf('d-ticket')).queryByRole('alert')).toBeNull();
    await waitFor(() => expect(cardOf('d-ticket')).toHaveFocus());
    expect(decisionBodies.slice(1)).toEqual([
      { decisionId: 'd-ticket', body: { approve: false } },
      { decisionId: 'd-ticket', body: { approve: false } },
    ]);
  });

  // improvements design-web.md UC-2 (AC-08.1, FR-08, IM-04): the third answer only on an MCP tool's card.
  // Catches: «Allow in this conversation» on a brief or on a tool card without a server, the answer sent without `allowInConversation`, or the re-read card
  //   showing the plain «Approved» instead of MC-4.
  it('AC-08.1: an MCP card answers «Allow in this conversation» with allowInConversation and shows MC-4; a brief and a code run keep their buttons', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-10-28T12:00:00+01:00'));
    const briefArgs = {
      deepAgent: DEEP_AGENT_NAME,
      question: 'Why does the export fail?',
      boundaries: 'Only logs for the week',
      result: 'Short report',
    };
    const brief = confirmation({
      decisionId: 'd-brief',
      agentId: 'root',
      description: 'Chat',
      kind: AGENTS_BRIEF_CONFIRMATION,
      tool: 'start_deep_agent',
      server: null,
      args: briefArgs,
      content: briefArgs,
      createdAt: fixtureTime(3),
    });
    // A tool card without a server (a code run, an agent's script): the right kind, still no third answer.
    const code = confirmation({
      decisionId: 'd-code',
      agentId: 'root',
      description: 'Chat',
      tool: 'run_code',
      server: null,
      args: {
        description: 'Count failures',
        class: 'read',
        script: 'return 1;',
      },
      content: { canCall: [] },
      createdAt: fixtureTime(3.5),
    });
    const ticket = confirmation({
      decisionId: 'd-ticket',
      agentId: 'root',
      description: 'Chat',
      tool: 'create_ticket',
      server: 'backoffice',
      args: { title: 'Export failure' },
      content: { title: 'Export failure' },
      toolTitle: 'Create ticket',
      createdAt: fixtureTime(4),
    });
    const conversation = serveConversation(
      THREAD,
      conversationView({
        thread: THREAD,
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
            content: { text: 'File a ticket about the failure' },
          }),
          historyEntry({
            kind: 'model_answer',
            seq: 2,
            content: { text: 'Two decisions needed.' },
          }),
        ],
        decisions: [brief, code, ticket],
      }),
    );
    const bodies: DecisionRequest[] = [];
    server.use(
      http.post(`${API}/api/decisions/d-ticket`, async ({ request }) => {
        const body = DecisionRequestSchema.parse(await request.json());
        bodies.push(body);
        conversation.view = {
          ...conversation.view,
          decisions: conversation.view.decisions.map(
            (decision): Confirmation =>
              decision.decisionId !== 'd-ticket'
                ? decision
                : {
                    ...decision,
                    status: 'resolved',
                    resolution: {
                      approve: true,
                      args: decision.args,
                      allowInConversation: true,
                    },
                    resolvedAt: fixtureTime(120),
                  },
          ),
        };
        return HttpResponse.json({
          outcome: 'resolved',
        } satisfies DecisionResponse);
      }),
    );
    const user = userEvent.setup();
    await openConversation('Two decisions needed.');
    const buttonsOf = (card: HTMLElement): string[] =>
      within(card)
        .getAllByRole('button')
        .map((button) => text(button))
        .filter((label) =>
          ['Approve', 'Allow in this conversation', 'Reject'].includes(label),
        );

    // Assert 1: three answers in the IM-04 order on the MCP card, none of them on the brief
    const ticketCard = await screen.findByRole('group', {
      name: 'Decision needed: Create ticket',
    });
    expect(buttonsOf(ticketCard)).toEqual([
      'Approve',
      'Allow in this conversation',
      'Reject',
    ]);
    const briefCard = screen.getByRole('group', {
      name: 'Brief: Why does the export fail?',
    });
    expect(
      within(briefCard).queryByRole('button', {
        name: 'Allow in this conversation',
      }),
    ).toBeNull();
    const codeCard = screen.getByRole('group', {
      name: 'Decision needed: Run code',
    });
    expect(buttonsOf(codeCard)).toEqual(['Approve', 'Reject']);

    // Act: the third answer
    await user.click(
      within(ticketCard).getByRole('button', {
        name: 'Allow in this conversation',
      }),
    );

    // Assert 2: the request carries the flag; the re-read card shows MC-4
    await waitFor(() =>
      expect(
        screen.getByText(
          'Allowed in this conversation: “Create ticket” without approval · 11:02',
        ),
      ).toBeInTheDocument(),
    );
    expect(bodies).toEqual([{ approve: true, allowInConversation: true }]);
  });
});

describe('Agent platform web: tree, agent page and controls (UC-4)', () => {
  // AC: AC-21.1 "Given the employee started an agent from the conversation, when the agent list is open, then the agent appears in the list without a reload, and a change of its status shows at once."
  // AC: AC-22.1 "Given an agent worked, when the employee opens it, then they see the task, the model's answers, the tool calls with arguments and results, the delivered and waiting messages, the action requests and the reports of child agents."
  // AC: AC-23.2 "Given an agent is open, when the employee interrupts, stops, continues or starts it over, then the outcome matches FR-08 and FR-09, and the new status shows in the history and in the list."
  // Behavior: /agents lists a root agent with a child in status "Working" (GET /agents)
  //   → a `tree` note arrives, the re-read adds a new root → the new row is in the tree without a page reload
  //   → open the agent (watch moves to `agent:<id>`, the first `ready` re-reads): history and status are shown
  //   → press "Stop": POST stop → the event line «Stopped by you» and a "Start over" button in the same place, focus kept there
  //   → press "Start over": POST restart answers 201 with a new agentId → the page of the new agent is open
  // Catches: the tree not refreshing on a `tree` note, the agent page not following the screen change (stale watch / old history),
  //   the control button not reflecting the status after stop, restart opening the old agent instead of the new one
  // Verification items:
  // - exactly one event source is open at any moment, also across the /agents → /agents/<id> switch (invariant 1)
  // - the stop button and "Start over" are one element whose label changes, so focus stays on it
  // - after restart the route is /agents/<new agentId>, and the page title/h1 belong to the new agent
  // @category: core-functionality
  // @dependency: LiveStore (watch switch), FeedStore (agent source), AgentTree, AgentScreen, AgentHeader, AgentStatus, threadsApiClient, MSW
  // @complexity: high
  it('AC-21.1 / AC-22.1 / AC-23.2: a new root appears in the tree on a `tree` note; the agent page shows history and status; stop swaps to "Start over"; restart opens the new agent', async () => {
    // Arrange: a working root of conversation `a` with a working child; the child's page holds its task and one tool call
    const root = {
      agentId: 'r1',
      description: 'Log review',
      threadId: 'a',
      threadTitle: 'Export',
      createdAt: fixtureTime(1),
      children: [
        agentNode({
          agentId: 'c1',
          parentId: 'r1',
          depth: 2,
          description: 'Error search',
          createdAt: fixtureTime(2),
        }),
      ],
    };
    const childAgent = (agentId: string, status: 'working' | 'stopped') => ({
      agentId,
      parentId: 'r1',
      depth: 2,
      description: 'Error search',
      status,
      threadId: 'a',
      threadTitle: 'Export',
      parentDescription: 'Log review',
    });
    const childEntries = [
      historyEntry({
        kind: 'task',
        seq: 1,
        content: { text: 'Find errors in the logs' },
      }),
      historyEntry({
        kind: 'model_answer',
        seq: 2,
        content: {
          text: 'Looking at the logs.',
          toolCalls: [
            {
              callId: 'c1',
              tool: 'search',
              server: 'logs',
              args: { query: 'errors' },
              state: 'done',
            },
          ],
        },
      }),
      historyEntry({
        kind: 'tool_result',
        seq: 3,
        content: {
          callId: 'c1',
          tool: 'search',
          server: 'logs',
          text: 'Three errors',
        },
      }),
    ];
    const agents = serveAgents([THREAD], agentListPage([root]), {
      c1: agentPageView({
        agent: childAgent('c1', 'working'),
        entries: childEntries,
      }),
    });
    const stopped: string[] = [];
    const restarted: string[] = [];
    server.use(
      http.post(`${API}/api/agents/:agentId/stop`, ({ params }) => {
        const agentId = String(params['agentId']);
        stopped.push(agentId);
        agents.pages[agentId] = agentPageView({
          agent: childAgent(agentId, 'stopped'),
          entries: [
            ...childEntries,
            historyEntry({
              kind: 'event',
              seq: 4,
              content: { event: 'stopped', reason: null },
            }),
          ],
        });
        return HttpResponse.json({ stopped: [agentId] } satisfies StopResponse);
      }),
      http.post(`${API}/api/agents/:agentId/restart`, ({ params }) => {
        restarted.push(String(params['agentId']));
        agents.pages['c2'] = agentPageView({
          agent: childAgent('c2', 'working'),
          entries: childEntries.slice(0, 1),
        });
        return HttpResponse.json({ agentId: 'c2' } satisfies RestartResponse, {
          status: 201,
        });
      }),
    );
    const user = userEvent.setup();
    const live = createTestLiveSource();
    const { router, setPathname } = renderWithRuntime({
      pathname: '/agents',
      liveSource: live,
    });

    // Assert (tree): the stream has no target; the root is expanded with its working child
    await waitFor(() =>
      expect(treeRows()).toEqual([
        'Log review: Working',
        'Error search: Working',
      ]),
    );
    expect(live.opened).toEqual([{ url: `${API}/api/events`, closed: false }]);

    // Act: a new root is stored and a `tree` note arrives
    agents.list = agentListPage([
      {
        agentId: 'r2',
        description: 'Sales summary',
        threadId: 'a',
        threadTitle: 'Export',
        status: 'completed',
        createdAt: fixtureTime(10),
        finishedAt: fixtureTime(20),
      },
      root,
    ]);
    live.emit('change', { threadId: 'a', kind: 'state' });

    // Assert: the new root is first in the tree without a reload (AC-21.1)
    await waitFor(() =>
      expect(treeRows()).toEqual([
        'Sales summary: Completed',
        'Log review: Working',
        'Error search: Working',
      ]),
    );

    // Act: open the child agent; the stream moves to it and its first `ready` re-reads
    setPathname('/agents/c1');
    const title = await screen.findByRole('heading', {
      level: 1,
      name: 'Error search',
    });
    await waitFor(() =>
      expect(live.current()?.url).toBe(`${API}/api/events?watch=agent%3Ac1`),
    );
    await waitFor(() =>
      expect(feedItems()).toEqual([
        'You: Find errors in the logs',
        'Answer: Looking at the logs. · 1 tool call',
      ]),
    );
    live.emit('ready', {});
    await waitFor(() => expect(agents.afterSeqs['c1']).toEqual([0, 3]));

    // Assert (agent page): the task under its caption «Assignment» (MC-21), the answer with its tool call, the status in the header (AC-22.1)
    expect(screen.getByText('Assignment')).toBeInTheDocument();
    expect(title).toHaveTextContent('Error search');
    expect(within(agentHeader()).getByText('Working')).toBeInTheDocument();

    // Act: «Stop»
    const control = within(agentHeader()).getByRole('button', {
      name: 'Stop',
    });
    await user.click(control);

    // Assert: «Stopped by you» ends the history; the same button now reads «Start over» and keeps focus (AC-23.2)
    await waitFor(() =>
      expect(feedItems().at(-1)).toBe('Event: Stopped by you'),
    );
    expect(within(agentHeader()).getByText('Stopped')).toBeInTheDocument();
    expect(
      within(agentHeader()).getByRole('button', { name: 'Start over' }),
    ).toBe(control);
    expect(control).toHaveFocus();
    expect(stopped).toEqual(['c1']);

    // Act: «Start over»; the server answers 201 with the new agent
    await user.click(control);

    // Assert: the router opens the new agent, not the old one
    await waitFor(() =>
      expect(router.push.mock.calls).toEqual([['/agents/c2']]),
    );
    expect(restarted).toEqual(['c1']);

    // Act: Next performs the navigation
    setPathname('/agents/c2');

    // Assert: the new agent's page — its own history and status, its `h1` focused, the stream watching it
    await waitFor(() =>
      expect(feedItems()).toEqual(['You: Find errors in the logs']),
    );
    const newTitle = screen.getByRole('heading', {
      level: 1,
      name: 'Error search',
    });
    await waitFor(() => expect(newTitle).toHaveFocus());
    expect(within(agentHeader()).getByText('Working')).toBeInTheDocument();
    expect(
      within(agentHeader()).getByRole('button', { name: 'Stop' }),
    ).toBeInTheDocument();
    await waitFor(() =>
      expect(live.current()?.url).toBe(`${API}/api/events?watch=agent%3Ac2`),
    );
    expect(agents.afterSeqs).toEqual({ c1: [0, 3, 3, 4], c2: [0] });

    // Assert (invariant 1): the stream followed every screen, one source at a time
    expect(live.opened).toEqual([
      { url: `${API}/api/events`, closed: true },
      { url: `${API}/api/events?watch=agent%3Ac1`, closed: true },
      { url: `${API}/api/events?watch=agent%3Ac2`, closed: false },
    ]);
    expect(live.mostOpenAtOnce()).toBe(1);
  });
});

describe('Agent platform web: the stream drops and comes back (UC-E1)', () => {
  // AC: AC-01.1 (platform, via the web shell) and AC-12.5 — a restart of the server loses no state the employee sees
  // AC: DC-3 (design-web) "While the event stream is broken, a connection line stands under the header; after ready it goes away, and the screen reads the rest without repeats and without scrolling."
  // AC: NFR-08 (connection line and announcements part only; widths and keyboard order stay L1)
  // Behavior: /chat/a with a tray entry and an open decision card → the event source reports an error → the connection line appears and
  //   the loss is announced → the source reopens and delivers `ready` → the view is re-read with the last afterSeq; the response has
  //   one new entry, the full `pending` and `decisions` → the connection line goes and the recovery is announced; the feed has the new
  //   entry once; the tray entry and the decision card are still there
  // Catches: after a reconnect the feed repeats or loses entries (re-read without afterSeq or with a stale one), the tray or the card is
  //   dropped because the state is not taken from the full `pending` / `decisions`, the connection line is stuck after `ready`
  // Verification items:
  // - the re-read request after `ready` carries afterSeq equal to the last known seq
  // - the loss and recovery are announced once each (MC-25), through the single polite live region
  // - the draft of the observed agent is reset by the re-read that added entries
  // @category: core-functionality
  // @dependency: LiveStore (injected source error → ready), FeedStore.refresh, ConnectionBar, Announcer, QueueTray, DecisionCard, MSW
  // @complexity: medium
  it('DC-3 / AC-12.5: the connection line shows and goes, the re-read after `ready` adds one entry with no repeats, and the tray and the decision card stay', async () => {
    // Arrange: the chat works with a message in the queue and a background agent's open request
    const queued = 'Add the quarter totals';
    const ticket = confirmation({
      decisionId: 'd-ticket',
      agentId: 'a1',
      description: 'Ticket review',
      tool: 'create_ticket',
      server: 'backoffice',
      args: { title: 'Export failure' },
      content: { title: 'Export failure' },
      createdAt: fixtureTime(2.5),
    });
    const firstEntries = [
      historyEntry({
        kind: 'task',
        seq: 1,
        content: { text: 'Build a sales report' },
      }),
      historyEntry({
        kind: 'model_answer',
        seq: 2,
        content: { text: 'Starting.', toolCalls: [] },
      }),
    ];
    const conversation = serveConversation(
      THREAD,
      conversationView({
        thread: THREAD,
        chat: {
          status: 'working',
          failureReason: null,
          rootAgentId: 'root',
          model: 'claude-haiku-4-5',
        },
        entries: firstEntries,
        pending: [
          pendingMessage({
            messageId: 'm1',
            text: queued,
            createdAt: fixtureTime(3),
          }),
        ],
        decisions: [ticket],
      }),
    );
    const { live } = await openConversation('Starting.');
    live.emit('ready', {});
    await waitFor(() => expect(conversation.served).toBe(2));
    const head = [
      'You: Build a sales report',
      'Answer: Starting.',
      'Decision: Decision needed: create_ticket (open)',
    ];
    const spoken = trackAnnouncements();

    // Act: the root's answer starts streaming, then the stream errors and closes itself
    live.emit('delta', {
      agentId: 'root',
      offset: 0,
      text: 'Preparing the result',
    });
    await waitFor(() =>
      expect(feedItems()).toEqual([...head, 'Answer: Preparing the result']),
    );
    live.fail({ closed: true });

    // Assert (lost): the connection line stands and the loss is announced once
    expect(await screen.findByText(CONNECTION_LINE)).toBeInTheDocument();
    await waitFor(() =>
      expect(spoken).toEqual(['Connection to the server lost']),
    );

    // Act: meanwhile the server stores the answer; the store reopens the stream after 2 s
    conversation.view = {
      ...conversation.view,
      entries: [
        ...firstEntries,
        historyEntry({
          kind: 'model_answer',
          seq: 3,
          content: { text: 'Preparing the result.', toolCalls: [] },
        }),
      ],
    };
    await waitFor(
      () =>
        expect(live.opened.slice(-2)).toEqual([
          { url: WATCH_A, closed: true },
          { url: WATCH_A, closed: false },
        ]),
      { timeout: 3000 },
    );
    expect(screen.getByText(CONNECTION_LINE)).toBeInTheDocument();
    live.emit('ready', {});

    // Assert (back): the line goes, the recovery is announced once, the feed adds the answer once in place of the draft
    await waitFor(() => expect(screen.queryByText(CONNECTION_LINE)).toBeNull());
    await waitFor(() =>
      expect(feedItems()).toEqual([...head, 'Answer: Preparing the result.']),
    );
    expect(spoken).toEqual([
      'Connection to the server lost',
      'Connection to the server restored',
    ]);
    expect(conversation.afterSeqs).toEqual([0, 2, 2]);

    // Assert: the tray and the decision card are still there, taken from the full `pending` and `decisions`
    const queueTray = tray();
    expect(queueTray).not.toBeNull();
    expect(
      within(queueTray ?? document.body).getByText('Waiting for delivery · 1'),
    ).toBeInTheDocument();
    expect(
      within(queueTray ?? document.body).getByText(queued),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('group', { name: 'Decision needed: create_ticket' }),
    ).toHaveAttribute('data-state', 'open');
    expect(live.mostOpenAtOnce()).toBe(1);
  });
});
