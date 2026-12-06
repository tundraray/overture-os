// self-learning / training-web - integration tests (Vitest + RTL + MSW 2, jsdom)
// Design Doc: docs/features/self-learning/design-training-web.md, Test Strategy UC-1 (the start from the card), UC-3 (the training
//   conversation takes no message); UXRD SL-01, TR-01, MC-9, MC-10.
//
// Harness (src/test/, as deep-agents-web.int.test.tsx): `renderWithRuntime({ pathname })` mounts the shell with mocked next/navigation;
//   MSW server from '@/test/msw-server' (`onUnhandledRequest: 'error'`); answers built to pass the schemas of `packages/contracts`.
// Mock boundary: network (MSW), next/navigation, the event source of LiveStore.
//
// Server-side proofs are not repeated here: who may train, start, read the texts and activate is apps/api self-learning-training (TR-5).

import {
  TrainingErrorCode,
  type ConversationView,
  type SendMessageResponse,
  type HistoryEntry,
  type LibraryChoices,
  type StopResponse,
  type TestRunStarted,
  type TestRunSummary,
  type TestRunTaken,
  type ThreadSummary,
  type TrainingActivated,
  type TrainingState,
  type TrainingView,
} from '@overture-os/contracts';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it, onTestFinished, vi } from 'vitest';
import {
  agentNode,
  conversationView,
  conversationWithTurns,
  currentUser,
  deepAgentContent,
  deepAgentOrigin,
  fixtureId,
  fixtureTime,
  historyEntry,
  recordDetail,
  recordSummary,
  testRunSummary,
  testRunView,
  threadList,
  threadSummary,
} from '@/test/fixtures';
import { server, threadListHandler } from '@/test/msw-server';
import {
  renderWithRuntime,
  type RenderWithRuntimeResult,
} from '@/test/render-with-runtime';

type User = ReturnType<typeof userEvent.setup>;

const API = 'http://api.test';
const AGENT_ID = fixtureId(81);
const TRAINING_ID = fixtureId(82);
const AGENT_NAME = 'Order review';

/** The page of Anna's self-learning deep agent, with the reads the record page makes. */
function recordPageHandlers() {
  return [
    threadListHandler(() => HttpResponse.json(threadList([]))),
    http.get(`${API}/api/library/${AGENT_ID}`, () =>
      HttpResponse.json(
        recordDetail({
          id: AGENT_ID,
          kind: 'deep_agent',
          name: AGENT_NAME,
          content: deepAgentContent({ selfLearning: true }),
        }),
      ),
    ),
    http.get(`${API}/api/library/choices`, () =>
      HttpResponse.json({
        servers: ['logs'],
        defaultModel: 'anthropic/claude-haiku-4-5',
        defaultMaxTurns: 40,
      } satisfies LibraryChoices),
    ),
    http.get(`${API}/api/library/${AGENT_ID}/training`, () =>
      HttpResponse.json({
        canTrain: true,
        selfLearning: true,
        capUsd: 2,
        running: null,
        lastFinished: null,
      } satisfies TrainingState),
    ),
  ];
}

describe('self-learning / training-web - integration (jsdom + MSW)', () => {
  // UC-1, MC-9. Catches: a refused start that shows nothing (or navigates anyway); a started training that does not open its conversation.
  it('WEB-T1: «Train» shows the refusal TRAINING_RUNNING as its text, and a started training opens its conversation', async () => {
    let answer: 'running' | 'started' = 'running';
    server.use(
      ...recordPageHandlers(),
      http.post(`${API}/api/library/${AGENT_ID}/training`, () =>
        answer === 'running'
          ? HttpResponse.json(
              {
                statusCode: 409,
                error: 'Conflict',
                errorCode: TrainingErrorCode.TRAINING_RUNNING,
                message: 'A training is running',
              },
              { status: 409 },
            )
          : HttpResponse.json({ trainingId: TRAINING_ID }, { status: 201 }),
      ),
    );
    const user = userEvent.setup();
    const { router } = renderWithRuntime({ pathname: `/library/${AGENT_ID}` });

    await user.click(await screen.findByRole('button', { name: 'Train' }));
    expect(
      await screen.findByText(/A training is running/),
    ).toBeInTheDocument();
    expect(router.push).not.toHaveBeenCalled();

    answer = 'started';
    await user.click(await screen.findByRole('button', { name: 'Train' }));
    await vi.waitFor(() =>
      expect(router.push).toHaveBeenCalledWith(`/chat/${TRAINING_ID}`),
    );
  });

  // UC-3, TR-01; trainer-continue TN-01. Catches: a composer in the training conversation while the trainer works; a «Stop»
  //   missing while it works, or one that stops anything but the conversation's root.
  it('WEB-T3: while the training works its conversation has no composer, and «Stop» stops its root', async () => {
    const thread = threadSummary({
      id: TRAINING_ID,
      title: `Training "${AGENT_NAME}"`,
    });
    const stops: string[] = [];
    server.use(
      threadListHandler(() => HttpResponse.json(threadList([thread]))),
      http.get(`${API}/api/threads/${TRAINING_ID}`, () =>
        HttpResponse.json(thread),
      ),
      http.get(`${API}/api/threads/${TRAINING_ID}/history`, () =>
        HttpResponse.json(
          conversationView({
            thread,
            chat: {
              status: 'working',
              failureReason: null,
              rootAgentId: TRAINING_ID,
              model: 'anthropic/claude-haiku-4-5',
              reasoning: 'off',
              retryable: false,
              compactable: false,
              waitReason: null,
            },
            training: {
              agentId: AGENT_ID,
              trainingId: TRAINING_ID,
              isRoot: true,
              testRun: false,
              run: null,
              closedReason: 'working',
              agentName: AGENT_NAME,
              round: 1,
            },
          }),
        ),
      ),
      // The footer reads the training for its end announcement (trainer-continue MC-4).
      http.get(`${API}/api/library/${AGENT_ID}/training/${TRAINING_ID}`, () =>
        HttpResponse.json({ error: 'Not Found' }, { status: 404 }),
      ),
      http.post(`${API}/api/agents/:agentId/stop`, ({ params }) => {
        stops.push(String(params.agentId));
        return HttpResponse.json({
          stopped: [TRAINING_ID],
        } satisfies StopResponse);
      }),
    );
    const user = userEvent.setup();
    renderWithRuntime({ pathname: `/chat/${TRAINING_ID}` });

    expect(
      await screen.findByText(
        'The trainer is working — you can write after the result.',
      ),
    ).toBeInTheDocument();
    expect(screen.queryByRole('textbox')).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Stop' }));
    await vi.waitFor(() => expect(stops).toEqual([TRAINING_ID]));
  });
});

// create-and-test / chat-web — Design Doc: docs/features/create-and-test/design-chat-web.md, Test Strategy UC-1 – UC-5, UC-7
//   (KD-1 – KD-7, Flows 1–2); UXRD v2.0 CT-01 – CT-09, MC-1 – MC-17. Server-side proofs (who may start, take and activate, the phases,
//   the rounds) are apps/api create-and-test-run.
describe('create-and-test / chat-web - integration (jsdom + MSW)', () => {
  const TEST_RUN_ID = fixtureId(83);
  const SOURCE_ID = fixtureId(84);
  const TAKEN_THREAD_ID = fixtureId(85);
  const DESCRIPTION = 'Review order errors';

  /** A finished tool call of a trainer's answer. */
  const call = (tool: string, callId: string, args: unknown = {}) => ({
    callId,
    tool,
    server: null,
    args,
    state: 'done' as const,
  });

  const planArgs = {
    name: AGENT_NAME,
    description: "Reviews the day's order errors",
    servers: ['logs'],
    tests: [{ task: "Find yesterday's errors", expected: 'A list of errors' }],
  };

  /** The run's agent once the trainer created it. */
  const createdAgent = { id: AGENT_ID, name: AGENT_NAME, deleted: false };

  /** The test run's conversation: the description, the trainer's plan, the confirmation, the agent's creation. */
  const confirmedEntries = [
    historyEntry({ kind: 'task', seq: 1, content: { text: DESCRIPTION } }),
    historyEntry({
      kind: 'model_answer',
      seq: 2,
      content: {
        text: 'The plan is ready',
        toolCalls: [call('propose_plan', 'plan-1', planArgs)],
      },
    }),
    historyEntry({
      kind: 'user_message',
      seq: 3,
      content: { text: 'Create and test' },
    }),
    historyEntry({
      kind: 'model_answer',
      seq: 4,
      content: {
        text: 'Creating the agent',
        toolCalls: [call('create_agent', 'create-1')],
      },
    }),
  ];

  const confirmedPlan = {
    callId: 'plan-1',
    revision: 1,
    state: 'confirmed' as const,
    at: fixtureTime(3),
  };

  const firstRound = (passed: number | null = null) => ({
    startCallId: 'create-1',
    requested: false,
    passed,
    total: passed === null ? null : 4,
  });

  /** GET /threads/:id/history of the test run's conversation; `working` — the trainer's root works. */
  const testRunConversation = (
    run: TestRunSummary,
    entries: HistoryEntry[],
    thread: ThreadSummary = threadSummary({
      id: TEST_RUN_ID,
      title: 'Testing a new agent',
      forkable: false,
    }),
  ) =>
    conversationView({
      thread,
      chat: {
        status: run.phase === 'working' ? 'working' : 'idle',
        failureReason: null,
        rootAgentId: TEST_RUN_ID,
        model: 'anthropic/claude-haiku-4-5',
        reasoning: 'off',
        retryable: false,
        compactable: false,
        waitReason: null,
      },
      entries,
      training: {
        agentId: run.agent?.id ?? null,
        trainingId: TEST_RUN_ID,
        isRoot: true,
        testRun: true,
        run,
        closedReason: run.phase === 'working' ? ('working' as const) : null,
        agentName: run.agent?.name ?? null,
        round: null,
      },
    });

  /** The list, the summary and the history of one conversation; `view` is read at every request. */
  const serveConversation = (view: () => ConversationView) => [
    threadListHandler(() => HttpResponse.json(threadList([view().thread]))),
    http.get(`${API}/api/threads/${view().thread.id}`, () =>
      HttpResponse.json(view().thread),
    ),
    http.get(`${API}/api/threads/${view().thread.id}/history`, () =>
      HttpResponse.json(view()),
    ),
  ];

  /** The paths and bodies of every POST the shell made. */
  const recordPosts = () => {
    const posts: { path: string; body: unknown }[] = [];
    const record = async ({ request }: { request: Request }) => {
      // An upload is multipart, not JSON.
      if (request.method !== 'POST' || request.url === `${API}/api/files`)
        return;
      const text = await request.clone().text();
      posts.push({
        path: new URL(request.url).pathname,
        body: text === '' ? undefined : JSON.parse(text),
      });
    };
    server.events.on('request:start', record);
    onTestFinished(() => {
      server.events.removeListener('request:start', record);
    });
    return posts;
  };

  /** The upload route answers with `errors.log` as the file `id`. */
  const uploadHandler = (id: string) =>
    http.post(`${API}/api/files`, () =>
      HttpResponse.json(
        {
          id,
          name: 'errors.log',
          mediaType: 'text/plain',
          kind: 'text',
          size: 12,
        },
        { status: 201 },
      ),
    );

  const attachLog = async (user: User) => {
    const picker = document.querySelector<HTMLInputElement>(
      'input[name="attach"]',
    );
    if (picker === null) throw new Error('no file input');
    await user.upload(
      picker,
      new File(['line 1'], 'errors.log', { type: 'text/plain' }),
    );
  };

  const chooseTestRun = async (user: User) => {
    await user.click(screen.getByRole('button', { name: 'Add' }));
    await user.click(
      await screen.findByRole('menuitem', {
        name: /Create and test an agent/,
      }),
    );
  };

  const waitForWatch = async (
    live: RenderWithRuntimeResult['live'],
    id: string,
  ) =>
    vi.waitFor(() =>
      expect(live.current()?.url).toBe(
        `${API}/api/events?watch=thread%3A${id}`,
      ),
    );

  const runCard = (name: RegExp) => screen.findByRole('group', { name });

  // UC-1: AC-09.1, AC-12.2, AC-12.3, AC-01.4, DC-1. Catches: the «+» row without the right; an empty field sent in a new chat;
  //   `originThreadId` in a new chat's body; a message sent to the feed on a refusal; the chip or the text lost on a refusal;
  //   a file attached with the chip that does not reach the trainer.
  it('UC-1: in an empty chat the action chip starts a test run without a conversation of its own; a refusal keeps the chip, the text and the file', async () => {
    const FILE_ID = fixtureId(87);
    let answer: 'running' | 'started' = 'running';
    server.use(
      threadListHandler(() => HttpResponse.json(threadList([]))),
      uploadHandler(FILE_ID),
      http.post(`${API}/api/test-runs`, () =>
        answer === 'running'
          ? HttpResponse.json(
              {
                statusCode: 409,
                message: 'A test run is running',
                errorCode: TrainingErrorCode.TEST_RUN_RUNNING,
                testRunId: SOURCE_ID,
                testRunTitle: 'Logs summary',
              },
              { status: 409 },
            )
          : HttpResponse.json(
              { testRunId: TEST_RUN_ID } satisfies TestRunStarted,
              { status: 201 },
            ),
      ),
    );
    const posts = recordPosts();
    const user = userEvent.setup();

    // Without the right: no row in «+»
    const withoutRight = renderWithRuntime({ pathname: '/' });
    await user.click(await screen.findByRole('button', { name: 'Add' }));
    await screen.findAllByRole('menuitem');
    expect(
      screen.queryByRole('menuitem', { name: /Create and test an agent/ }),
    ).toBeNull();
    withoutRight.unmount();

    // With the right: the chip; an empty field is not sent
    server.use(
      http.get(`${API}/api/auth/me`, () =>
        HttpResponse.json(currentUser({ trainOwn: true })),
      ),
    );
    const view = renderWithRuntime({ pathname: '/' });
    await chooseTestRun(user);
    expect(
      await screen.findByRole('button', {
        name: 'Remove: Create and test an agent',
      }),
    ).toBeInTheDocument();
    const submit = screen.getByRole('button', { name: 'Create and test' });
    expect(submit).toBeDisabled();
    const field = screen.getByRole('textbox', { name: 'Message' });
    await user.click(field);
    await user.keyboard('{Enter}');

    // Refused: MC-3 under the field; the chip and the text stay; nothing reached a conversation
    await attachLog(user);
    await user.type(field, DESCRIPTION);
    await vi.waitFor(() => expect(submit).toBeEnabled());
    await user.click(submit);
    const alert = await screen.findByText(/^A test run “/);
    expect(alert).toHaveTextContent(
      'A test run “Logs summary” is already running — wait for its result or stop it.',
    );
    expect(
      within(alert).getByRole('link', { name: 'Logs summary' }),
    ).toHaveAttribute('href', `/chat/${SOURCE_ID}`);
    expect(field).toHaveValue(DESCRIPTION);
    expect(
      screen.getByRole('button', {
        name: 'Remove: Create and test an agent',
      }),
    ).toBeInTheDocument();
    expect(view.router.push).not.toHaveBeenCalled();

    // Started: the body has no `originThreadId`, the test run's conversation opens
    answer = 'started';
    await user.click(submit);
    await vi.waitFor(() =>
      expect(view.router.push).toHaveBeenCalledWith(`/chat/${TEST_RUN_ID}`),
    );
    expect(posts).toEqual([
      {
        path: '/api/test-runs',
        body: { description: DESCRIPTION, files: [FILE_ID] },
      },
      {
        path: '/api/test-runs',
        body: { description: DESCRIPTION, files: [FILE_ID] },
      },
    ]);
  });

  // UC-2: AC-09.2, AC-12.1. Catches: a body without the conversation's `originThreadId`; a fork without its divider.
  it('UC-2: in a conversation an empty field starts the test run in its fork, which opens with the divider', async () => {
    const source = threadSummary({ id: SOURCE_ID, title: 'Jira review' });
    const fork = threadSummary({
      id: TEST_RUN_ID,
      title: 'Jira review',
      forkable: false,
      forkedFrom: { threadId: SOURCE_ID, title: 'Jira review', throughSeq: 2 },
    });
    let open = source;
    server.use(
      http.get(`${API}/api/auth/me`, () =>
        HttpResponse.json(currentUser({ trainOwn: true })),
      ),
      threadListHandler(() => HttpResponse.json(threadList([open]))),
      http.get(`${API}/api/threads/${SOURCE_ID}`, () =>
        HttpResponse.json(source),
      ),
      http.get(`${API}/api/threads/${SOURCE_ID}/history`, () =>
        HttpResponse.json(
          conversationWithTurns(source, ['Review Jira', 'Done']),
        ),
      ),
      http.get(`${API}/api/threads/${TEST_RUN_ID}`, () =>
        HttpResponse.json(fork),
      ),
      http.get(`${API}/api/threads/${TEST_RUN_ID}/history`, () =>
        HttpResponse.json(
          testRunConversation(
            testRunSummary(),
            [
              historyEntry({
                kind: 'task',
                seq: 1,
                content: { text: 'Review Jira' },
              }),
              historyEntry({
                kind: 'model_answer',
                seq: 2,
                content: { text: 'Done' },
              }),
              historyEntry({
                kind: 'event',
                seq: 3,
                content: { event: 'forked', reason: null, model: null },
              }),
            ],
            fork,
          ),
        ),
      ),
      http.post(`${API}/api/test-runs`, () =>
        HttpResponse.json({ testRunId: TEST_RUN_ID } satisfies TestRunStarted, {
          status: 201,
        }),
      ),
    );
    const posts = recordPosts();
    const user = userEvent.setup();
    const view = renderWithRuntime({ pathname: `/chat/${SOURCE_ID}` });
    await screen.findByText('Done');

    await chooseTestRun(user);
    await user.click(screen.getByRole('button', { name: 'Create and test' }));
    await vi.waitFor(() =>
      expect(view.router.push).toHaveBeenCalledWith(`/chat/${TEST_RUN_ID}`),
    );
    expect(posts).toEqual([
      {
        path: '/api/test-runs',
        body: { description: '', originThreadId: SOURCE_ID },
      },
    ]);

    open = fork;
    view.setPathname(`/chat/${TEST_RUN_ID}`);
    const divider = await vi.waitFor(() => {
      const element = document.querySelector<HTMLElement>(
        '[data-slot="feed-divider"]',
      );
      if (element === null) throw new Error('no feed divider');
      return element;
    });
    expect(divider).toHaveTextContent('Forked from “Jira review”');
    expect(
      within(divider).getByRole('link', { name: 'Jira review' }),
    ).toHaveAttribute('href', `/chat/${SOURCE_ID}`);
  });

  // UC-3: feed-widgets AC-04.4, FW-05 (KD-4); AC-13.1, AC-13.7. Catches: answer buttons on a compact card in the feed; an
  //   «Open» that opens no tab with the whole card; «Take» in the tab without the take route or the agent's chip in the
  //   field; the plan's button in the tab without a message carrying its label; buttons on a replaced plan; an outcome
  //   that never reaches the card in the tab.
  it('UC-3: the offer and plan cards only open their tabs; «Take this agent» and «Create and test» answer from the tab; a replaced plan has no buttons', async () => {
    const offerView = testRunConversation(
      testRunSummary({
        offer: {
          callId: 'offer-1',
          agentId: AGENT_ID,
          state: 'waiting',
          at: null,
        },
      }),
      [
        historyEntry({ kind: 'task', seq: 1, content: { text: DESCRIPTION } }),
        historyEntry({
          kind: 'model_answer',
          seq: 2,
          content: {
            text: 'Found a similar agent',
            toolCalls: [call('offer_agent', 'offer-1', { agentId: AGENT_ID })],
          },
        }),
      ],
    );
    const taken = threadSummary({ id: TAKEN_THREAD_ID, title: 'Summary' });
    server.use(
      ...serveConversation(() => offerView),
      http.get(`${API}/api/threads/${TAKEN_THREAD_ID}`, () =>
        HttpResponse.json(taken),
      ),
      http.get(`${API}/api/threads/${TAKEN_THREAD_ID}/history`, () =>
        HttpResponse.json(conversationWithTurns(taken, ['Summary', 'Done'])),
      ),
      http.get(`${API}/api/library`, () =>
        HttpResponse.json([
          recordSummary({ id: AGENT_ID, kind: 'deep_agent', name: AGENT_NAME }),
        ]),
      ),
      http.post(`${API}/api/test-runs/${TEST_RUN_ID}/take`, () =>
        HttpResponse.json({
          threadId: TAKEN_THREAD_ID,
          record: { id: AGENT_ID, kind: 'deep_agent', name: AGENT_NAME },
        } satisfies TestRunTaken),
      ),
    );
    const posts = recordPosts();
    const user = userEvent.setup();
    const offer = renderWithRuntime({ pathname: `/chat/${TEST_RUN_ID}` });

    // The card holds only «Open»; the whole card with its buttons is in the tab
    const offerCard = await screen.findByRole('group', { name: AGENT_NAME });
    expect(
      within(offerCard)
        .getAllByRole('button')
        .map((button) => button.textContent),
    ).toEqual(['Open']);
    await user.click(
      within(offerCard).getByRole('button', {
        name: `Open “${AGENT_NAME}” in panel`,
      }),
    );
    const offerPanel = await screen.findByRole('complementary', {
      name: 'Panel',
    });
    expect(
      within(offerPanel).getByRole('tab', { name: AGENT_NAME }),
    ).toHaveAttribute('aria-selected', 'true');
    const offerTab = await within(offerPanel).findByRole('group', {
      name: /There is a similar agent/,
    });
    await user.click(
      within(offerTab).getByRole('button', { name: 'Take this agent' }),
    );
    await vi.waitFor(() =>
      expect(offer.router.push).toHaveBeenCalledWith(
        `/chat/${TAKEN_THREAD_ID}`,
      ),
    );
    expect(posts.map((post) => post.path)).toEqual([
      `/api/test-runs/${TEST_RUN_ID}/take`,
    ]);
    offer.setPathname(`/chat/${TAKEN_THREAD_ID}`);
    expect(
      await screen.findByRole('button', { name: `Remove: ${AGENT_NAME}` }),
    ).toBeInTheDocument();
    offer.unmount();

    // Two plans: the first replaced by the second, which waits
    const plansEntries = [
      historyEntry({ kind: 'task', seq: 1, content: { text: DESCRIPTION } }),
      historyEntry({
        kind: 'model_answer',
        seq: 2,
        content: {
          text: 'Plan',
          toolCalls: [
            call('propose_plan', 'plan-1', { ...planArgs, name: 'Summary' }),
          ],
        },
      }),
      historyEntry({
        kind: 'user_message',
        seq: 3,
        content: { text: 'Add Jira' },
      }),
      historyEntry({
        kind: 'model_answer',
        seq: 4,
        content: {
          text: 'Corrected plan',
          toolCalls: [call('propose_plan', 'plan-2', planArgs)],
        },
      }),
    ];
    const plansOf = (second: 'waiting' | 'confirmed') =>
      testRunConversation(
        testRunSummary({
          plans: [
            { callId: 'plan-1', revision: 1, state: 'replaced', at: null },
            {
              callId: 'plan-2',
              revision: 2,
              state: second,
              at: second === 'confirmed' ? fixtureTime(5) : null,
            },
          ],
        }),
        plansEntries,
      );
    let plansView = plansOf('waiting');
    server.use(
      ...serveConversation(() => plansView),
      http.post(`${API}/api/threads/${TEST_RUN_ID}/messages`, () =>
        HttpResponse.json({ messageId: null } satisfies SendMessageResponse, {
          status: 202,
        }),
      ),
    );
    const { live } = renderWithRuntime({ pathname: `/chat/${TEST_RUN_ID}` });
    const openPlan = async (name: string) => {
      const card = await screen.findByRole('group', { name });
      expect(
        within(card)
          .getAllByRole('button')
          .map((button) => button.textContent),
      ).toEqual(['Open']);
      await user.click(
        within(card).getByRole('button', { name: `Open “${name}” in panel` }),
      );
      const shown = await screen.findByRole('complementary', {
        name: 'Panel',
      });
      return within(shown).findByRole('group', { name: new RegExp(name) });
    };

    const replaced = await openPlan('Plan · Summary');
    expect(replaced).toHaveTextContent('Replaced by the plan below');
    expect(within(replaced).queryByRole('button')).toBeNull();

    const waiting = await openPlan(`Plan · ${AGENT_NAME}`);
    await user.click(
      within(waiting).getByRole('button', { name: 'Create and test' }),
    );
    await vi.waitFor(() =>
      expect(posts.at(-1)).toEqual({
        path: `/api/threads/${TEST_RUN_ID}/messages`,
        body: { text: 'Create and test', sendKey: expect.any(String) },
      }),
    );

    // The answer comes with the conversation: the card in the tab shows it, without its button
    await waitForWatch(live, TEST_RUN_ID);
    plansView = plansOf('confirmed');
    live.emit('ready', {});
    await vi.waitFor(() => expect(waiting).toHaveTextContent(/Confirmed · /));
    expect(
      within(waiting).queryByRole('button', { name: 'Create and test' }),
    ).toBeNull();
  });

  // UC-4: AC-01.3, AC-14.1 – AC-14.3. Catches: a composer while the trainer works; a refusal without trainer-continue MC-3; a round
  //   asked for whose card is not under its own `startCallId`.
  it('UC-4: the footer follows the phase; a refused request keeps its text; a round asked for gets its own card', async () => {
    const fixAnswer = historyEntry({
      kind: 'model_answer',
      seq: 6,
      content: {
        text: 'Fixing',
        toolCalls: [call('propose_version', 'fix-1')],
      },
    });
    const viewOf = (run: Partial<TestRunSummary>, extra: HistoryEntry[] = []) =>
      testRunConversation(
        testRunSummary({
          agent: createdAgent,
          plans: [confirmedPlan],
          ...run,
        }),
        [...confirmedEntries, ...extra],
      );
    const working = {
      phase: 'working' as const,
      step: 'Running the tests',
    };
    let current = viewOf({ ...working, rounds: [firstRound()] });
    server.use(
      ...serveConversation(() => current),
      http.post(`${API}/api/threads/${TEST_RUN_ID}/messages`, () =>
        HttpResponse.json(
          {
            statusCode: 409,
            message: 'The test run takes no message now',
            errorCode: TrainingErrorCode.TRAINING_RUNNING,
          },
          { status: 409 },
        ),
      ),
    );
    const user = userEvent.setup();
    const { live } = renderWithRuntime({ pathname: `/chat/${TEST_RUN_ID}` });
    const reread = async (next: ConversationView) => {
      current = next;
      live.emit('ready', {});
    };

    // Working: the line with «Stop», no field; the compact card names the step while the run works, the last judged
    //   round once it is over (feed-widgets compact-card, Variants)
    expect(
      await screen.findByText(
        'The trainer is working — you can write after the result.',
      ),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Stop' })).toBeInTheDocument();
    expect(screen.queryByRole('textbox', { name: 'Message' })).toBeNull();
    const card = await runCard(new RegExp(`^Test of “${AGENT_NAME}”`));
    expect(card).toHaveTextContent('Now: Running the tests');
    await waitForWatch(live, TEST_RUN_ID);

    // Result: the card's round result; the field; a request the run takes not now is refused by MC-17 and keeps its text
    await reread(
      viewOf({ phase: 'result', status: 'done', rounds: [firstRound(3)] }),
    );
    await vi.waitFor(() =>
      expect(card).toHaveTextContent('First version — 3 of 4'),
    );
    const field = await screen.findByRole('textbox', { name: 'Message' });
    expect(field).toHaveAttribute(
      'placeholder',
      'Ask to fix the agent or ask about the test…',
    );
    await user.type(field, 'Fix the third test');
    await user.keyboard('{Enter}');
    expect(
      await screen.findByText(
        `Couldn't send: training “${AGENT_NAME}” is in progress — continue after it.`,
      ),
    ).toBeInTheDocument();
    expect(field).toHaveValue('Fix the third test');

    // A round asked for: its card stands under its own call; the first card keeps its result
    await reread(
      viewOf(
        {
          ...working,
          step: 'Fixing the agent',
          rounds: [
            firstRound(3),
            {
              startCallId: 'fix-1',
              requested: true,
              passed: null,
              total: null,
            },
          ],
        },
        [
          historyEntry({
            kind: 'user_message',
            seq: 5,
            content: { text: 'Fix the third test' },
          }),
          fixAnswer,
        ],
      ),
    );
    const fixCard = await runCard(new RegExp(`^Fix 1 · “${AGENT_NAME}”`));
    expect(fixCard).toHaveTextContent('Now: Fixing the agent');
    expect(card).toHaveTextContent('First version — 3 of 4');
    expect(card).not.toHaveTextContent('Now:');
    const fixAnswerText = screen.getByText('Fixing');
    expect(
      fixAnswerText.compareDocumentPosition(fixCard) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();

    // Ended at the cap: the conversation still takes a message (a message revives the run)
    await reread(
      viewOf({
        phase: 'ended',
        status: 'stopped',
        capped: true,
        rounds: [firstRound(3)],
      }),
    );
    expect(
      await screen.findByRole('textbox', { name: 'Message' }),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Stop' })).toBeNull();
  });

  // conversation-files CF-01, CF-04 in the test run's composer. Catches: a test run's composer without «Attach files» in
  //   «+», or one whose message reaches the trainer without its files; «+» putting a chip or a command the composer does
  //   not show.
  it('UC-4b: the test run composer attaches a file through «+» and sends it to the trainer with the message', async () => {
    const FILE_ID = fixtureId(86);
    const sends: unknown[] = [];
    server.use(
      http.get(`${API}/api/auth/me`, () =>
        HttpResponse.json(currentUser({ trainOwn: true })),
      ),
      ...serveConversation(() =>
        testRunConversation(testRunSummary(), confirmedEntries.slice(0, 1)),
      ),
      uploadHandler(FILE_ID),
      http.post(
        `${API}/api/threads/${TEST_RUN_ID}/messages`,
        async ({ request }) => {
          sends.push(await request.json());
          return HttpResponse.json(
            { messageId: null } satisfies SendMessageResponse,
            { status: 202 },
          );
        },
      ),
    );
    const user = userEvent.setup();
    renderWithRuntime({ pathname: `/chat/${TEST_RUN_ID}` });
    const field = await screen.findByRole('textbox', { name: 'Message' });

    await user.click(screen.getByRole('button', { name: 'Add' }));
    const items = (await screen.findAllByRole('menuitem')).map(
      (item) => item.textContent,
    );
    // trainer-continue TN-01: a trainer's «+» only attaches files.
    expect(items).toEqual([expect.stringMatching(/^Attach files/)]);
    await user.keyboard('{Escape}');

    await attachLog(user);
    await user.type(field, 'Why does this fail?');
    await user.keyboard('{Enter}');
    await vi.waitFor(() =>
      expect(sends).toEqual([
        {
          text: 'Why does this fail?',
          files: [FILE_ID],
          sendKey: expect.any(String),
        },
      ]),
    );
  });

  // UC-5: AC-10.1, AC-10.2, AC-10.4, AC-08.1, AC-08.2, DC-2, DC-3. Catches: a panel that opens by itself; the activation of another
  //   version than the one chosen; «Run of test» links of a deleted agent.
  it('UC-5: the run tab opens only by «Open» of the card; its rounds and fixes; the activation names the version; a deleted agent has no runs', async () => {
    const version = (n: number, canActivate: boolean) => ({
      versionId: fixtureId(100 + n),
      version: n,
      requested: false,
      passed: n,
      total: 3,
      errors: 0,
      toolCalls: 4,
      costUsd: 0.004,
      changes: n === 1 ? null : `Change ${n - 1}`,
      texts: { prompt: `Instructions ${n}`, subagents: [], scripts: [] },
      canActivate,
    });
    const tests = (rounds: number) =>
      [1, 2].map((number) => ({
        task: `Test ${number}`,
        expected: 'Reply',
        rounds: Array.from({ length: rounds }, (_, index) => ({
          conversationId: fixtureId(110 + number * 10 + index),
          errors: 0,
          toolCalls: 2,
          costUsd: 0.001,
          verdict: 'passed' as const,
          reason: null,
        })),
      }));
    let tab = testRunView({
      id: TEST_RUN_ID,
      agentId: AGENT_ID,
      rounds: [version(1, false)],
      tests: tests(1),
    });
    const activations: unknown[] = [];
    // A replay of version 1 while the library row is at version 3: the nested card offers no paid re-run.
    const replay = agentNode({
      agentId: fixtureId(120),
      status: 'completed',
      origin: { ...deepAgentOrigin(), recordId: AGENT_ID, name: AGENT_NAME },
    });
    server.use(
      ...serveConversation(() => ({
        ...testRunConversation(
          testRunSummary({
            phase: 'result',
            status: 'done',
            agent: createdAgent,
            plans: [confirmedPlan],
            rounds: [firstRound(3)],
          }),
          confirmedEntries,
        ),
        agents: [replay],
      })),
      http.get(`${API}/api/test-runs/${TEST_RUN_ID}`, () =>
        HttpResponse.json(tab),
      ),
      http.get(`${API}/api/library`, () =>
        HttpResponse.json([
          recordSummary({
            id: AGENT_ID,
            kind: 'deep_agent',
            name: AGENT_NAME,
            version: 3,
          }),
        ]),
      ),
      http.post(
        `${API}/api/test-runs/${TEST_RUN_ID}/activate`,
        async ({ request }) => {
          activations.push(await request.json());
          tab = {
            ...tab,
            activatedAt: fixtureTime(60),
            activeVersion: 3,
            rounds: tab.rounds.map((round) => ({
              ...round,
              canActivate: false,
            })),
          };
          return HttpResponse.json({
            version: 3,
            activatedAt: fixtureTime(60),
          } satisfies TrainingActivated);
        },
      ),
    );
    const user = userEvent.setup();
    // The first visit opens the tab by «Open»; a later visit gets the saved tab back on its own (feed-widgets AC-08.1).
    const openTab = async (saved = false) => {
      const view = renderWithRuntime({ pathname: `/chat/${TEST_RUN_ID}` });
      const card = await runCard(new RegExp(`^Test of “${AGENT_NAME}”`));
      if (!saved) {
        expect(
          screen.queryByRole('complementary', { name: 'Panel' }),
        ).toBeNull();
        await user.click(
          within(card).getByRole('button', { name: /^Open “Test of/ }),
        );
      }
      const panel = await screen.findByRole('complementary', {
        name: 'Panel',
      });
      expect(
        within(panel).getByRole('tab', { name: 'Test' }),
      ).toBeInTheDocument();
      await within(panel).findByRole('heading', { name: 'Tests' });
      return { view, panel };
    };

    // One round: no activation, «Delete agent»
    const one = await openTab();
    expect(
      within(one.panel).queryByRole('button', { name: /^Make active/ }),
    ).toBeNull();
    expect(
      await within(one.panel).findByRole('button', { name: 'Delete agent' }),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Run again' })).toBeNull();
    one.view.unmount();

    // Three rounds: each test has three round lines, two fixes to compare and to activate; «Fix 2» activates version 3
    tab = testRunView({
      id: TEST_RUN_ID,
      agentId: AGENT_ID,
      rounds: [version(1, false), version(2, true), version(3, true)],
      tests: tests(3),
    });
    const three = await openTab(true);
    const testList = within(three.panel)
      .getAllByRole('list', { name: 'Tests' })
      .find((list) => list.tagName === 'OL');
    if (testList === undefined) throw new Error('no list of tests');
    const testItems = within(testList).getAllByRole('listitem');
    expect(testItems).toHaveLength(2);
    for (const item of testItems)
      for (const round of ['First version', 'Fix 1', 'Fix 2'])
        expect(item).toHaveTextContent(round);
    expect(
      within(three.panel).getByRole('heading', {
        name: 'What fix 1 changes',
      }),
    ).toBeInTheDocument();
    expect(
      within(three.panel).getByRole('heading', {
        name: 'What fix 2 changes',
      }),
    ).toBeInTheDocument();
    const activate = within(three.panel).getAllByRole('button', {
      name: /^Make active: Fix /,
    });
    expect(activate).toHaveLength(2);
    await user.click(activate[1]);
    const dialog = await screen.findByRole('alertdialog', {
      name: 'Make “Fix 2” the active version?',
    });
    await user.click(
      within(dialog).getByRole('button', { name: 'Make active' }),
    );
    await vi.waitFor(() => expect(activations).toEqual([{ version: 3 }]));
    expect(
      await within(three.panel).findByText(/^Active since /),
    ).toBeInTheDocument();
    three.view.unmount();

    // A deleted agent: «The agent was deleted.», no runs to open
    tab = testRunView({
      id: TEST_RUN_ID,
      agentId: AGENT_ID,
      rounds: [version(1, false)],
      tests: tests(1),
      canDelete: false,
      agent: {
        id: AGENT_ID,
        name: AGENT_NAME,
        description: 'Reviews order errors',
        deleted: true,
        content: deepAgentContent(),
      },
    });
    const deleted = await openTab(true);
    expect(
      within(deleted.panel).getByText('The agent was deleted.'),
    ).toBeInTheDocument();
    expect(
      within(deleted.panel).queryByRole('link', { name: /^Run of test / }),
    ).toBeNull();
  });

  // UC-7: AC-10.3. Catches: a tab other than «Training» opened by «Progress and outcome»; an activation past the
  //   training's route.
  it('UC-7: «Progress and outcome» opens the tab «Training» with the changes, the comparison, the spend and the recommendation; activation calls the route', async () => {
    const thread = threadSummary({
      id: TRAINING_ID,
      title: `Training "${AGENT_NAME}"`,
      forkable: false,
    });
    const texts = (prompt: string) => ({ prompt, subagents: [], scripts: [] });
    const activations: string[] = [];
    server.use(
      ...serveConversation(() =>
        conversationView({
          thread,
          chat: {
            status: 'idle',
            failureReason: null,
            rootAgentId: TRAINING_ID,
            model: 'anthropic/claude-haiku-4-5',
            reasoning: 'off',
            retryable: false,
            compactable: false,
            waitReason: null,
          },
          training: {
            agentId: AGENT_ID,
            trainingId: TRAINING_ID,
            isRoot: true,
            testRun: false,
            run: null,
            closedReason: null,
            agentName: AGENT_NAME,
            round: 1,
          },
        }),
      ),
      http.get(`${API}/api/library/${AGENT_ID}/training/${TRAINING_ID}`, () =>
        HttpResponse.json({
          agent: { id: AGENT_ID, name: AGENT_NAME },
          startedBy: 'Anna Smith',
          startedAt: fixtureTime(0),
          round: 1,
          baseVersion: 1,
          status: 'done',
          failureReason: null,
          cappedAt: null,
          spentUsd: 0.42,
          capUsd: 2,
          pool: [],
          proposal: {
            version: 2,
            base: texts('Old instructions'),
            proposed: texts('New instructions'),
            changes: 'Added a date check',
            explanation: null,
          },
          comparisons: [
            {
              task: "Yesterday's errors",
              verdict: 'proposed_better',
              reason: 'Found more',
              base: null,
              proposed: null,
            },
          ],
          totals: {
            base: { errors: 1, toolCalls: 3, costUsd: 0.01 },
            proposed: { errors: 0, toolCalls: 2, costUsd: 0.01 },
          },
          recommended: true,
          activatedAt: null,
          activeVersion: 1,
          canActivate: true,
        } satisfies TrainingView),
      ),
      http.post(
        `${API}/api/library/${AGENT_ID}/training/${TRAINING_ID}/activate`,
        () => {
          activations.push(TRAINING_ID);
          return HttpResponse.json({
            version: 2,
            activatedAt: fixtureTime(60),
          } satisfies TrainingActivated);
        },
      ),
    );
    const user = userEvent.setup();
    renderWithRuntime({ pathname: `/chat/${TRAINING_ID}` });

    await user.click(
      await screen.findByRole('button', { name: 'Progress and outcome' }),
    );
    const panel = await screen.findByRole('complementary', {
      name: 'Panel',
    });
    expect(
      within(panel).getByRole('tab', { name: 'Training' }),
    ).toBeInTheDocument();
    expect(within(panel).queryByRole('tab', { name: /Diagram/ })).toBeNull();
    expect(within(panel).queryByRole('tab', { name: /Plan/ })).toBeNull();
    expect(
      await within(panel).findByRole('heading', {
        name: 'What version 2 changes',
      }),
    ).toBeInTheDocument();
    expect(
      within(panel).getByRole('heading', {
        name: 'Comparison on past tasks',
      }),
    ).toBeInTheDocument();
    expect(panel).toHaveTextContent('spent $0.42 of $2.00');
    expect(panel).toHaveTextContent(
      'Recommended: better in 1 task, worse in 0, equal in 0.',
    );

    await user.click(
      within(panel).getByRole('button', { name: 'Make active' }),
    );
    const dialog = await screen.findByRole('alertdialog', {
      name: 'Make version 2 active?',
    });
    await user.click(
      within(dialog).getByRole('button', { name: 'Make active' }),
    );
    await vi.waitFor(() => expect(activations).toEqual([TRAINING_ID]));
  });
});
