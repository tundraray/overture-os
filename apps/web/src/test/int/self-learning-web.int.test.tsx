// self-learning / training-web - integration tests (Vitest + RTL + MSW 2, jsdom)
// Design Doc: docs/features/self-learning/design-training-web.md, Test Strategy UC-1 (the start from the card), UC-3 (the training
//   conversation takes no message); UXRD SL-01, TR-01, MC-9, MC-10; create-and-test design-chat-web.md UC-7 (the tab «Training»).
//
// Harness (src/test/, as deep-agents-web.int.test.tsx): `renderWithRuntime({ pathname })` mounts the shell with mocked next/navigation;
//   MSW server from '@/test/msw-server' (`onUnhandledRequest: 'error'`); answers built to pass the schemas of `packages/contracts`.
// Mock boundary: network (MSW), next/navigation, the event source of LiveStore.
//
// Server-side proofs are not repeated here: who may train, start, read the texts and activate is apps/api self-learning-training (TR-5).

import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it, vi } from 'vitest';

import {
  TrainingErrorCode,
  type ConversationView,
  type LibraryChoices,
  type StopResponse,
  type TrainingActivated,
  type TrainingState,
  type TrainingView,
} from '@overture-os/contracts';
import {
  conversationView,
  deepAgentContent,
  fixtureId,
  fixtureTime,
  threadList,
  threadSummary,
} from '@overture-os/contracts/testing';

import { recordDetail } from '@/test/fixtures';
import { server, threadListHandler } from '@/test/msw-server';
import { renderWithRuntime } from '@/test/render-with-runtime';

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
        attemptLimit: 3,
        running: null,
        lastFinished: null,
      } satisfies TrainingState),
    ),
  ];
}

describe('self-learning / training-web - integration (jsdom + MSW)', () => {
  // UC-1, MC-9. Catches: a refused start that shows nothing (or navigates anyway); a started training that does not open its conversation.
  it('WEB-T1: the start window shows the refusal TRAINING_RUNNING as its text, and a started training opens its conversation', async () => {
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
    const start = await screen.findByRole('button', { name: 'Start training' });
    await user.click(start);
    expect(
      await screen.findByText(/A training is running/),
    ).toBeInTheDocument();
    expect(router.push).not.toHaveBeenCalled();

    answer = 'started';
    await user.click(start);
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
              contextTokens: null,
              compactionThreshold: 180_000,
              cli: null,
              costUsd: 0,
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

  // UC-7: AC-10.3, AC-25.1, AC-25.3. Catches: a tab other than «Training» opened by «Progress and outcome»; the round's
  //   attempts missing or the main attempt folded; an activation past the training's route.
  it('UC-7: «Progress and outcome» opens the tab «Training» with the spend and the attempts, the main one open with its changes and tasks; activation calls the route', async () => {
    const thread = threadSummary({
      id: TRAINING_ID,
      title: `Training "${AGENT_NAME}"`,
      forkable: false,
    });
    const texts = (prompt: string) => ({
      model: null,
      servers: [],
      prompt,
      subagents: [],
      scripts: [],
      procedures: [],
      skills: [],
    });
    const side = (solved: number, costPerSolved: number | null) => ({
      durationMs: 1000,
      steps: 1,
      modelCalls: 1,
      toolCalls: 2,
      subagents: 0,
      depth: 0,
      inputTokens: 100,
      outputTokens: 10,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
      costUsd: 0.2,
      errors: {
        invalidArguments: 0,
        refusals: 0,
        connection: 0,
        limits: 0,
        procedures: 0,
      },
      reAsks: 0,
      solved,
      costPerSolved,
    });
    const activations: number[] = [];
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
            contextTokens: null,
            compactionThreshold: 180_000,
            cli: null,
            costUsd: 0,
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
          startedAt: fixtureTime(0),
          round: 1,
          baseVersion: 1,
          status: 'done',
          failureReason: null,
          cappedAt: null,
          spentUsd: 0.42,
          capUsd: 2,
          pool: [],
          activeVersion: 1,
          goal: null,
          attemptLimit: 3,
          openAttempt: null,
          base: texts('Old instructions'),
          tasks: [{ task: "Yesterday's errors", replay: null, excluded: null }],
          attempts: [
            {
              number: 1,
              version: 2,
              hypothesis: {
                observation: 'Dates were not checked',
                change: 'Added a date check',
                expectedEffect: 'Fewer wrong dates',
                risk: 'Slower answers',
              },
              texts: texts('New instructions'),
              pairs: [
                {
                  base: {
                    kind: 'assessed',
                    scores: { correctness: 2 },
                    critical: [],
                    quality: 2,
                    reason: 'Wrong date',
                  },
                  attempt: {
                    kind: 'assessed',
                    scores: { correctness: 4 },
                    critical: [],
                    quality: 4,
                    reason: 'Right date',
                  },
                  replay: null,
                  solved: { base: false, attempt: true },
                },
              ],
              outcome: {
                assessed: 5,
                tasks: 5,
                passed: true,
                failure: null,
                quality: 3.6,
                baseQuality: 3.4,
                attempt: side(5, 0.18),
                base: side(4, 0.24),
                costUsd: 0.3,
                threshold: 2.5,
                drop: 0.25,
              },
              standing: { kind: 'recommended', as: ['balanced'] },
              canActivate: true,
              activatedAt: null,
            },
          ],
          payback: null,
          roundEnd: 'attempt_limit',
        } satisfies TrainingView),
      ),
      http.post(
        `${API}/api/library/${AGENT_ID}/training/${TRAINING_ID}/activate`,
        async ({ request }) => {
          activations.push(
            ((await request.json()) as { version: number }).version,
          );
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
      await within(panel).findByRole('heading', { name: 'Attempts' }),
    ).toBeInTheDocument();
    const attempt = within(panel).getByRole('article', {
      name: 'Attempt 1 · version 2',
    });
    expect(attempt).toHaveTextContent('best on balance');
    expect(attempt).toHaveTextContent(
      'Passed the quality check: 3.6 against 3.4 for version 1.',
    );
    expect(
      within(attempt).getByRole('button', { name: 'Collapse attempt 1' }),
    ).toHaveAttribute('aria-expanded', 'true');
    expect(
      within(attempt).getByRole('heading', {
        name: 'What the attempt changes',
      }),
    ).toBeInTheDocument();
    const task = within(
      within(attempt).getByRole('list', { name: 'Tasks' }),
    ).getByRole('listitem');
    expect(task).toHaveTextContent("Yesterday's errors");
    expect(task).toHaveTextContent('Attempt 1: quality 4.0, solved');
    expect(task).toHaveTextContent('Version 1: quality 2.0, not solved');
    expect(panel).toHaveTextContent('spent $0.42 of $2.00');

    await user.click(
      within(panel).getByRole('button', { name: 'Make attempt 1 active' }),
    );
    const dialog = await screen.findByRole('alertdialog', {
      name: 'Make attempt 1 active?',
    });
    await user.click(
      within(dialog).getByRole('button', { name: 'Make active' }),
    );
    await vi.waitFor(() => expect(activations).toEqual([2]));
  });
});
