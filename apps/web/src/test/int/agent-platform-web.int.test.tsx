import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it, onTestFinished } from 'vitest';

import type { TestLiveSource } from '@overture-os/client/testing';
import {
  AGENTS_BRIEF_CONFIRMATION,
  DecisionRequestSchema,
  SendMessageRequestSchema,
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
import {
  agentNode,
  agentPageView,
  confirmation,
  conversationView,
  fixtureId,
  fixtureTime,
  historyEntry,
  pendingMessage,
  threadList,
  threadSummary,
} from '@overture-os/contracts/testing';

import {
  DEEP_AGENT_NAME,
  deepAgentOrigin,
  deferred,
  type Deferred,
} from '@/test/fixtures';
import { createTestLiveSource } from '@/test/live-source';
import { server, threadListHandler } from '@/test/msw-server';
import { saveAgentTab } from '@/test/panel';
import { renderWithRuntime } from '@/test/render-with-runtime';

const API = 'http://api.test';
const THREAD = threadSummary({ id: 'a', title: 'Export' });
/** The stream once the shell watches conversation `a`. */
const WATCH_A = `${API}/api/events?watch=thread%3Aa`;
/** The second stream while the tab of agent `c1` is on screen. */
const WATCH_C1 = `${API}/api/events?watch=agent%3Ac1`;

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
    threadListHandler(() => HttpResponse.json(threadList([thread]))),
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

/** The rows of a turn's message: the chain's summary, the rows on screen along it, the waiting call and the answer. */
const ANSWER_ROW =
  '[data-slot="chain-trigger"], [data-slot="tool-fallback-root"], [data-slot="subagent-list"], [data-slot="reasoning-root"], [data-slot="answer-text"], [data-slot="compact-card"], [data-slot="artifact-card"], [data-slot="agent-handoff"], [data-slot="agent-status-event"]';

/**
 * A turn's message as rows in order: the chain by its summary, a call row by its tool and outcome,
 * a subagent block by its accessible name and each item's name and status, a report handoff by its agent's name, a
 * reasoning row by its label, each text as it reads.
 */
function answerRows(content: Element | null): string[] {
  if (content === null) return [];

  return Array.from(content.querySelectorAll(ANSWER_ROW)).flatMap((row) => {
    switch (row.getAttribute('data-slot')) {
      case 'chain-trigger':
        return [
          `Chain: ${text(row.querySelector('[data-slot="chain-trigger-label"]'))}`,
        ];
      case 'tool-fallback-root':
        return [
          `${text(row.querySelector('[data-slot="tool-fallback-trigger"] [title]'))} (${row.getAttribute('data-outcome') ?? '?'})`,
        ];
      case 'subagent-list': {
        // A handoff item reads as its own row (`agent-handoff`); a list of handoffs alone draws no block row.
        const items = Array.from(row.querySelectorAll('li'))
          .filter((item) => item.dataset.variant !== 'handoff')
          .map(
            (item) =>
              `${text(item.querySelector('[title]'))} (${item.querySelector('[data-slot="agent-status"]')?.getAttribute('aria-label') ?? '?'})`,
          );

        return items.length === 0
          ? []
          : [
              `Block ${row.getAttribute('aria-label') ?? '?'}: ${items.join(', ')}`,
            ];
      }
      case 'reasoning-root':
        return [
          text(row.querySelector('[data-slot="reasoning-trigger-label"]')),
        ];
      case 'agent-handoff':
        return [`Handoff: ${text(row.querySelector('[title]'))}`];
      case 'compact-card':
      case 'artifact-card':
        return [row.getAttribute('aria-label') ?? '?'];
      case 'agent-status-event':
        return [`Event: ${textWithout(row, 'time, [aria-hidden]')}`];
      default: {
        const line = text(row);
        return line === '' ? [] : [line];
      }
    }
  });
}

const FEED_ITEM =
  '[data-slot="aui_user-message-root"], [data-slot="aui_assistant-message-root"], [data-slot="aui_feed-part"]';

/** One feed item as a line: who speaks and what, or which card with its accessible name and state. */
function describeFeedItem(item: HTMLElement): string {
  if (item.dataset.slot === 'aui_user-message-root') {
    return `You: ${text(item.querySelector('.aui-user-message-content'))}`;
  }
  if (item.dataset.slot === 'aui_assistant-message-root') {
    return `Answer: ${answerRows(
      item.querySelector('[data-slot="aui_assistant-message-content"]'),
    ).join(' · ')}`;
  }

  const card = item.querySelector(
    '[data-slot="compact-card"], [data-slot="artifact-card"]',
  );

  if (card !== null) return `${card.getAttribute('aria-label')}`;

  const event = item.querySelector('[data-slot="agent-status-event"]');
  if (event !== null) {
    return `Event: ${textWithout(event, 'time, [aria-hidden]')}`;
  }

  return `? ${text(item)}`;
}

/**
 * The feed of `screenPart`, top to bottom — of the page, its main conversation. While the agent works and the user's message is last, the library adds
 * an empty assistant placeholder that is no feed item.
 */
function feedItems(screenPart: ParentNode = document): string[] {
  const group = screenPart.querySelector('[data-slot="aui_message-group"]');
  if (group === null) return [];

  return Array.from(
    group.querySelectorAll<HTMLElement>(FEED_ITEM),
    describeFeedItem,
  ).filter((item) => item !== 'Answer: ');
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

/** Every phrase the shell's single polite live region speaks from now on, in order. */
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
// Local helpers of a sub-agent's tab: the emulated agent API and its header.

type AgentServer = {
  /** What GET /agents/:agentId/history holds now, by agent. */
  pages: Record<string, AgentPageView>;
  /** `afterSeq` of every history read, by agent, in request order. */
  afterSeqs: Record<string, number[]>;
};

/** Given: GET /agents/:agentId/history answers from one server-side state. */
function serveAgents(pages: Record<string, AgentPageView>): AgentServer {
  const state: AgentServer = { pages, afterSeqs: {} };

  server.use(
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

/** The header of the open sub-agent's tab: its `h2` and its neighbours, the status label and the control button. */
function agentHeader(tab: HTMLElement): HTMLElement {
  const header = within(tab).getByRole('heading', {
    level: 2,
    name: 'Error search',
  }).parentElement;

  if (header === null) throw new Error('the agent header is not rendered');

  return header;
}

describe('Agent platform web: the conversation feed, live and after a re-read', () => {
  it('live draft is replaced by its history entry, the subagent block stands at its start call, and the re-read repeats no entry', async () => {
    // Arrange: a chat answer with an MCP call and its result, a confirmed brief, a deep agent run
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

    const run = (status: 'working' | 'completed') =>
      agentNode({
        agentId: 'w1',
        name: 'Research',
        origin: deepAgentOrigin(),
        description: 'Research',
        status,
        createdAt: fixtureTime(5),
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
              agentIds: ['w1'],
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
          reasoning: 'off',
          retryable: false,
          compactable: false,
          waitReason: null,
          contextTokens: null,
          compactionThreshold: 180_000,
          cli: null,
          costUsd: 0,
        },
        entries: firstEntries,
        decisions: [brief],
        agents: [run('working')],
      }),
    );

    // The task is what the first read shows before the draft.
    const { live } = await openConversation(
      'Find out why the nightly export fails',
    );

    // Act: `ready` re-reads from the last seq; the root's answer streams in as `delta` parts
    live.emit('ready', {});
    await waitFor(() => expect(conversation.served).toBe(2));
    const draftHead = 'Started the research, ';

    live.emit('delta', {
      agentId: THREAD.id,
      generationId: 'generation-1',
      kind: 'text',
      offset: 0,
      text: draftHead,
    });

    live.emit('delta', {
      agentId: THREAD.id,
      generationId: 'generation-1',
      kind: 'text',
      offset: draftHead.length,
      text: 'waiting for the report.',
    });

    // Assert (live): the turn is one message — its one-step chain open as that step's row, then the turn's texts, the
    // subagent block with the working agent and the draft as the answer
    const task = 'You: Find out why the nightly export fails';

    await waitFor(() =>
      expect(feedItems()).toEqual([
        task,
        'Answer: Chain: Working · search (success) · Looking at the logs. · Preparing a brief. · Block One agent: Research (Working) · Started the research, waiting for the report.',
      ]),
    );

    // Act: the server stores the answer and the report, the run completes; a `tree` note re-reads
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
      agents: [run('completed')],
    };

    live.emit('change', { threadId: 'a', kind: 'state' });

    // Assert (after the re-read): the draft gave way to its entry, the completed run is its report's handoff in the
    // block, the report draws no item of its own, no repeats
    await waitFor(() =>
      expect(feedItems()).toEqual([
        task,
        expect.stringMatching(
          /^Answer: Chain: Worked .+ · 1 tool call · search \(success\) · Looking at the logs\. · Preparing a brief\. · Handoff: Research · Started the research, waiting for the report\.$/,
        ),
      ]),
    );

    expect(conversation.afterSeqs).toEqual([0, 5, 5]);
  });
});

describe('Agent platform web: the queue tray and "Interrupt"', () => {
  it('an accepted message stands in the tray then in the feed; "Interrupt" sends no body; a 500 returns the text with the send error', async () => {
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
          reasoning: 'off',
          retryable: false,
          compactable: false,
          waitReason: null,
          contextTokens: null,
          compactionThreshold: 180_000,
          cli: null,
          costUsd: 0,
        },
        entries: firstEntries,
      }),
    );

    const queued = 'Add the quarter totals';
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
              content: { event: 'interrupted', reason: null, model: null },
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
    expect(send).toBeEnabled(); // no isRunning — sending stays open while the chat works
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

    // Act 2: «Interrupt»; that it keeps the typed text is proven in composer.aui.test.tsx
    await user.click(screen.getByRole('button', { name: 'Interrupt' }));

    // Assert 2: the request has no body; the re-read adds the event
    await waitFor(() =>
      expect(feedItems()).toEqual([
        'You: Build a sales report',
        'Answer: Starting.',
        `You: ${queued}`,
        // The interrupt ends the turn the queued message opened: its event line is that turn's message.
        'Answer: Event: Interrupted by you',
      ]),
    );

    expect(interruptBodies).toEqual(['']);

    // Act 3: the server refuses the next message
    await user.clear(composer);
    await user.type(composer, refused);
    await user.click(screen.getByRole('button', { name: 'Send' }));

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

describe('Agent platform web: the decision card', () => {
  it('an edited brief is sent with its deep agent; a failed decline shows an error and the same button retries', async () => {
    const briefArgs = {
      deepAgent: DEEP_AGENT_NAME,
      question: 'Why does the export fail?',
      boundaries: 'Only logs for the week',
      result: 'Short report',
    };

    // The call hands the deep agent a file the card does not show: an edited brief sends it back.
    const brief = confirmation({
      decisionId: 'd-brief',
      agentId: 'root',
      description: 'Chat',
      kind: AGENTS_BRIEF_CONFIRMATION,
      tool: 'start_deep_agent',
      server: null,
      args: { ...briefArgs, files: [fixtureId(9)] },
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
    await openConversation('I propose a brief.');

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

    // Assert 1: approve with the deep agent unchanged and the edited question
    await waitFor(() => expect(decisionBodies).toHaveLength(1));

    expect(decisionBodies).toEqual([
      {
        decisionId: 'd-brief',
        body: {
          approve: true,
          args: {
            deepAgent: DEEP_AGENT_NAME,
            files: [fixtureId(9)],
            question: 'Why does the nightly export fail?',
            boundaries: 'Only logs for the week',
            result: 'Short report',
          },
        },
      },
    ]);

    // Act 2: decline the background agent's request, open once the brief has left; the first POST is lost
    const ticketCard = screen.getByRole('group', {
      name: 'Decision needed: Create ticket',
    });

    const reject = await within(ticketCard).findByRole('button', {
      name: 'Reject',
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

    await user.click(reject);

    expect(await within(ticketCard).findByRole('alert')).toHaveTextContent(
      "Couldn't send the decision. Try again.",
    );

    expect(ticketCard).toHaveAttribute('data-state', 'open');

    expect(within(ticketCard).getByRole('button', { name: 'Reject' })).toBe(
      reject,
    );

    expect(reject).toBeEnabled();
    expect(reject).not.toHaveAttribute('aria-busy');

    // Act 3: the same button again
    await user.click(reject);

    // Assert 3: the decline went out again
    await waitFor(() => expect(decisionBodies).toHaveLength(3));

    expect(decisionBodies.slice(1)).toEqual([
      { decisionId: 'd-ticket', body: { approve: false } },
      { decisionId: 'd-ticket', body: { approve: false } },
    ]);
  });

  // the third answer only on an MCP tool's card.
  // Catches: «Allow in this conversation» on a brief or on a tool card without a server, or the answer sent without
  //   `allowInConversation`.
  it('an MCP card answers «Allow in this conversation» with allowInConversation; a brief and a code run keep their buttons', async () => {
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

    // The stack opens the earliest card, the brief; each other card opens by its head.
    const open = async (card: HTMLElement): Promise<void> =>
      user.click(within(card).getByRole('button', { expanded: false }));

    const ticketCard = await screen.findByRole('group', {
      name: 'Decision needed: Create ticket',
    });

    await open(ticketCard);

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

    await open(codeCard);
    expect(buttonsOf(codeCard)).toEqual(['Approve', 'Reject']);

    // Act: the third answer
    await open(ticketCard);

    await user.click(
      within(ticketCard).getByRole('button', {
        name: 'Allow in this conversation',
      }),
    );

    // Assert 2: the request carries the flag
    await waitFor(() =>
      expect(bodies).toEqual([{ approve: true, allowInConversation: true }]),
    );
  });
});

describe("Agent platform web: a sub-agent's tab and its controls", () => {
  it('the tab shows history and status; stop swaps to "Start over"; restart opens the new agent\'s tab', async () => {
    // Arrange: conversation `a` with the tab of a working sub-agent, whose chat holds its task and one tool call
    const childAgent = (agentId: string, status: 'working' | 'stopped') => ({
      agentId,
      parentId: 'r1',
      depth: 2,
      description: 'Error search',
      status,
      threadId: 'a',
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

    serveConversation(THREAD, conversationView({ thread: THREAD }));
    saveAgentTab('a', { agentId: 'c1', name: 'Error search' });

    const agents = serveAgents({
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
              content: { event: 'stopped', reason: null, model: null },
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

    renderWithRuntime({
      pathname: '/chat/a',
      liveSource: live,
      media: { '(min-width: 1024px)': true, '(min-width: 768px)': true },
    });

    const tab = await screen.findByRole('complementary', { name: 'Panel' });

    await waitFor(() =>
      expect(feedItems(tab)).toEqual([
        'You: Find errors in the logs',
        // A chain of one step shows as that step's row; the turn's text follows it.
        'Answer: Chain: Working · search (success) · Looking at the logs.',
      ]),
    );

    live.emit('ready', {}, { url: WATCH_C1 });
    await waitFor(() => expect(agents.afterSeqs['c1']).toEqual([0, 3]));

    // Assert: the task under its caption «Assignment», the answer with its tool call, the status in the header
    expect(within(tab).getByText('Assignment')).toBeInTheDocument();
    expect(within(agentHeader(tab)).getByText('Working')).toBeInTheDocument();

    // Act: «Stop»
    const control = within(agentHeader(tab)).getByRole('button', {
      name: 'Stop',
    });

    // By keyboard: jsdom has no layout, so the panel's resize handle takes the focus of any pointer press.
    control.focus();
    await user.keyboard('{Enter}');

    // Assert: «Stopped by you» ends the history — the last part of the turn it ended; the same button now reads «Start over»
    // and keeps focus
    await waitFor(() =>
      expect(feedItems(tab).at(-1)).toMatch(/· Event: Stopped by you$/),
    );

    expect(within(agentHeader(tab)).getByText('Stopped')).toBeInTheDocument();

    expect(
      within(agentHeader(tab)).getByRole('button', { name: 'Start over' }),
    ).toBe(control);

    expect(control).toHaveFocus();
    expect(stopped).toEqual(['c1']);

    // Act: «Start over»; the server answers 201 with the new agent
    await user.click(control);

    // Assert: the new agent's tab stands next to the old one and is selected — its own history and status, the second stream on it
    await waitFor(() =>
      expect(feedItems(tab)).toEqual(['You: Find errors in the logs']),
    );

    expect(restarted).toEqual(['c1']);

    expect(
      within(tab)
        .getAllByRole('tab', { name: 'Error search' })
        .map((pill) => pill.getAttribute('aria-selected')),
    ).toEqual(['false', 'true']);

    expect(within(agentHeader(tab)).getByText('Working')).toBeInTheDocument();

    expect(
      within(agentHeader(tab)).getByRole('button', { name: 'Stop' }),
    ).toBeInTheDocument();

    expect(agents.afterSeqs).toEqual({ c1: [0, 3, 3, 4], c2: [0] });
    expect(live.current({ url: WATCH_C1 })).toBeUndefined();

    expect(
      live.current({ url: `${API}/api/events?watch=agent%3Ac2` }),
    ).toBeDefined();

    expect(live.current()?.url).toBe(WATCH_A);
    expect(live.mostOpenAtOnce()).toBe(2);
  });
});

describe('Agent platform web: the stream drops and comes back', () => {
  it('the connection line shows and goes, the re-read after `ready` adds one entry with no repeats, and the tray and the decision card stay', async () => {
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
          reasoning: 'off',
          retryable: false,
          compactable: false,
          waitReason: null,
          contextTokens: null,
          compactionThreshold: 180_000,
          cli: null,
          costUsd: 0,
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
    const head = ['You: Build a sales report', 'Answer: Starting.'];
    const spoken = trackAnnouncements();

    // Act: the root's answer starts streaming, then the stream errors and closes itself
    live.emit('delta', {
      agentId: THREAD.id,
      generationId: 'generation-1',
      kind: 'text',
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
      // An answer without calls ends the work so far, not the turn: the later answer stays in the turn until the next user message.
      expect(feedItems()).toEqual([
        'You: Build a sales report',
        'Answer: Starting. · Preparing the result.',
      ]),
    );

    expect(spoken).toEqual([
      'Connection to the server lost',
      'Connection to the server restored',
    ]);

    expect(conversation.afterSeqs).toEqual([0, 2, 2]);

    // Assert: the tray and the waiting card are still there, taken from the full `pending` and `decisions`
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
