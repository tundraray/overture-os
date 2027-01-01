import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it, vi } from 'vitest';

import {
  type Comparison,
  type ConversationView,
  type InterruptResponse,
  type LibraryChoices,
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
import { server } from '@/test/msw-server';
import { savePanelTab } from '@/test/panel';
import { renderWithRuntime } from '@/test/render-with-runtime';
import { threadListHandler } from '@/test/web-handlers';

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
        running: null,
        lastFinished: null,
      } satisfies TrainingState),
    ),
  ];
}

const thread = threadSummary({
  id: TRAINING_ID,
  title: `Training "${AGENT_NAME}"`,
  forkable: false,
});

/** The trainer's conversation of the training, left with its tab «Training» open. */
function trainerConversation(status: 'working' | 'idle') {
  savePanelTab(TRAINING_ID, { kind: 'run' });

  const view: ConversationView = conversationView({
    thread,
    chat: { ...conversationView().chat, status, rootAgentId: TRAINING_ID },
    training: {
      agentId: AGENT_ID,
      trainingId: TRAINING_ID,
      isRoot: true,
      testRun: false,
      status: 'running',
      checks: [],
      closedReason: null,
      agentName: AGENT_NAME,
    },
  });

  return [
    threadListHandler(() => HttpResponse.json(threadList([thread]))),
    http.get(`${API}/api/threads/${TRAINING_ID}`, () =>
      HttpResponse.json(thread),
    ),
    http.get(`${API}/api/threads/${TRAINING_ID}/history`, () =>
      HttpResponse.json(view),
    ),
  ];
}

const trainingHandler = (view: TrainingView) =>
  http.get(`${API}/api/trainings/${TRAINING_ID}`, () =>
    HttpResponse.json(view),
  );

/** Two completed checks, one version each, both against version 1. */
function twoChecks(): TrainingView {
  const texts = {
    model: null,
    servers: [],
    prompt: 'Review the orders.',
    subagents: [],
    scripts: [],
    procedures: [],
    skills: [],
  };

  const comparison = (version: number): Comparison => ({
    version,
    tasks: 1,
    criteriaTotal: 2,
    unverified: { base: 0, version: 0 },
    rows: [
      {
        key: 'criteria',
        base: 1,
        version: 2,
        difference: 1,
        change: 'gain',
      },
    ],
  });

  const check = (number: number, version: number) => ({
    id: fixtureId(90 + number),
    number,
    status: 'completed' as const,
    versions: [version],
    compareWith: 1,
    progress: { runsEnded: 2, runs: 2, tasksAssessed: 1, tasks: 1 },
    tasksChanged: false,
    tasks: [],
    comparisons: [comparison(version)],
  });

  return {
    id: TRAINING_ID,
    startedAt: fixtureTime(0),
    status: 'running',
    failureReason: null,
    spentUsd: 0.42,
    goal: null,
    description: null,
    agent: null,
    activeVersion: 1,
    versions: [1, 2, 3].map((number) => ({
      number,
      hypothesis: null,
      texts,
    })),
    checks: [check(1, 2), check(2, 3)],
  };
}

describe('self-learning / training-web - integration (jsdom + MSW)', () => {
  // Catches: a started training that does not open its conversation.
  it('a started training opens its conversation', async () => {
    server.use(
      ...recordPageHandlers(),
      http.post(`${API}/api/library/${AGENT_ID}/training`, () =>
        HttpResponse.json({ trainingId: TRAINING_ID }, { status: 201 }),
      ),
    );

    const user = userEvent.setup();
    const { router } = renderWithRuntime({ pathname: `/library/${AGENT_ID}` });

    await user.click(await screen.findByRole('button', { name: 'Train' }));
    const start = await screen.findByRole('button', { name: 'Start training' });
    await user.click(start);

    await vi.waitFor(() =>
      expect(router.push).toHaveBeenCalledWith(`/chat/${TRAINING_ID}`),
    );
  });

  // Catches: a working trainer the user cannot write to, or «Interrupt» stopping the check instead of the reply.
  it('a trainer at work keeps the message field, and «Interrupt» only interrupts it', async () => {
    const posts: string[] = [];

    server.use(
      ...trainerConversation('working'),
      trainingHandler({ ...twoChecks(), checks: [] }),
      http.post(`${API}/api/*`, ({ request }) => {
        posts.push(new URL(request.url).pathname);
        return HttpResponse.json({
          outcome: 'interrupted',
        } satisfies InterruptResponse);
      }),
    );

    const user = userEvent.setup();
    renderWithRuntime({ pathname: `/chat/${TRAINING_ID}` });

    const interrupt = await screen.findByRole('button', { name: 'Interrupt' });
    expect(screen.getByRole('textbox')).toBeEnabled();
    await user.click(interrupt);

    await vi.waitFor(() =>
      expect(posts).toContain(`/api/threads/${TRAINING_ID}/interrupt`),
    );

    expect(posts.filter((path) => /interrupt|stop/.test(path))).toEqual([
      `/api/threads/${TRAINING_ID}/interrupt`,
    ]);
  });

  // Catches: a choice of an earlier version that leaves the latest comparison on the screen.
  it('choosing an earlier version shows its comparison', async () => {
    server.use(...trainerConversation('idle'), trainingHandler(twoChecks()));

    const user = userEvent.setup();
    renderWithRuntime({ pathname: `/chat/${TRAINING_ID}` });

    expect(
      await screen.findByRole('heading', {
        name: 'Version 3 against version 1',
      }),
    ).toBeInTheDocument();

    // The keyboard: without layout the panel's resize handle takes every pointer press.
    screen.getByRole('combobox', { name: 'Version' }).focus();
    await user.keyboard('{Enter}');

    await user.click(
      await screen.findByRole('option', { name: 'Version 2 · check 1' }),
    );

    expect(
      await screen.findByRole('heading', {
        name: 'Version 2 against version 1',
      }),
    ).toBeInTheDocument();
  });

  // Catches: a training shown, or a load failure offered for retry, to someone who did not start it.
  it('someone other than the starter sees «Not found»', async () => {
    server.use(
      ...trainerConversation('idle'),
      http.get(`${API}/api/trainings/${TRAINING_ID}`, () =>
        HttpResponse.json({ error: 'Not Found' }, { status: 404 }),
      ),
    );

    renderWithRuntime({ pathname: `/chat/${TRAINING_ID}` });

    expect(await screen.findByText('Not found')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull();
  });
});
