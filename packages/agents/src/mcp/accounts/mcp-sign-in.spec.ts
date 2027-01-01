import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { Logger } from '@overture-os/common';
import type { RuntimeTaskRow } from '@overture-os/db';
import type { Question, Task } from '@overture-os/runtime';

import { MidStepQuestions } from '../questions/mid-step-questions';

import type { McpCredentials } from './mcp-accounts';
import { McpSignIn } from './mcp-sign-in';

const OWNER = 'user-anna';
const ROOT = 'conversation';
const SERVER = 'tracker';
const SHORT_MS = 1000;
const LONG_MS = 60_000;

const LOGGER: Logger = {
  debug: () => {},
  info: () => {},
  warn: () => {},
  error: () => {},
  child: () => LOGGER,
};

/** The conversation's questions in memory and Anna's account on the server, with the sign-in over them. */
function conversation(options: {
  readonly connected: boolean;
  /** Anna signs in on the open card once this many waits have begun; `null` — never. */
  readonly signsInAfterWaits: number | null;
  /** The right to the tool is taken away once a wait has begun. */
  readonly losesRight: boolean;
}) {
  const cards: { taskId: string; status: string; row: RuntimeTaskRow }[] = [];
  const results = new Map<string, unknown>();
  const listeners = new Set<(payload: string) => void>();
  let connected = options.connected;
  let allowed = true;
  let waits = 0;

  function close(taskId: string, status: 'completed' | 'stopped') {
    const card = cards.find((each) => each.taskId === taskId);
    if (card?.status !== 'waiting') return;

    card.status = status;

    for (const listener of listeners) {
      listener(JSON.stringify({ rootId: ROOT, taskId, status }));
    }
  }

  const questions = new MidStepQuestions(
    {
      ask: async (_askerId: string, ownerId: string, input: Question) => {
        const taskId = `card-${cards.length + 1}`;
        const row = { taskId, rootId: ROOT, ownerId, input };

        cards.push({
          taskId,
          status: 'waiting',
          row: row as unknown as RuntimeTaskRow,
        });

        return taskId;
      },
      get: async (taskId: string) =>
        ({
          taskId,
          status: cards.find((card) => card.taskId === taskId)?.status,
          result: results.get(taskId),
        }) as Task,
      stop: async (taskId: string) => {
        close(taskId, 'stopped');
        return [taskId];
      },
    },
    {
      subscribeTree: (listener) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
    },
    { notify: async () => {} },
    { needsDecision: async () => {} },
  );

  const signIn = new McpSignIn(
    questions,
    {
      credentialsFor: async () =>
        (connected
          ? { kind: 'ready' }
          : { kind: 'auth_required' }) as McpCredentials,
      connectCard: async () => ({
        server: SERVER,
        url: 'https://tracker.test/mcp',
        mode: 'token',
      }),
      usableTools: async () => [
        { server: SERVER, tools: allowed ? ['create_issue'] : [] },
      ],
    },
    {
      listWaitingOfType: async () =>
        cards.filter((card) => card.status === 'waiting').map(({ row }) => row),
    },
  );

  function yieldSlot() {
    waits += 1;
    if (options.losesRight) allowed = false;
    if (waits !== options.signsInAfterWaits) return;

    connected = true;

    for (const { taskId, status } of cards) {
      if (status !== 'waiting') continue;

      results.set(taskId, { approve: true });
      close(taskId, 'completed');
    }
  }

  return {
    request: (callId: string, limitMs: number) =>
      signIn.request({
        agentId: `agent-of-${callId}`,
        ownerId: OWNER,
        rootId: ROOT,
        description: 'Look up',
        callId,
        server: SERVER,
        tool: 'create_issue',
        args: {},
        signal: new AbortController().signal,
        waitUntil: Date.now() + limitMs,
        yieldSlot,
        logger: LOGGER,
      }),
    cardStatuses: () => cards.map(({ status }) => status),
  };
}

describe('McpSignIn', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it.each([
    {
      name: 'two calls at once wait on one card, and its answer reaches both',
      connected: false,
      signsInAfterWaits: 2,
      limits: [LONG_MS, LONG_MS],
      outcomes: ['signed_in', 'signed_in'],
      cards: ['completed'],
    },
    {
      name: 'a user who has already signed in is not asked',
      connected: true,
      signsInAfterWaits: null,
      limits: [LONG_MS],
      outcomes: ['signed_in'],
      cards: [],
    },
    {
      name: 'a user who lost the right to the tool while the card waited has no access though he signed in',
      connected: false,
      signsInAfterWaits: 1,
      losesRight: true,
      limits: [LONG_MS],
      outcomes: ['no_access'],
      cards: ['completed'],
    },
    {
      name: 'at the limit the card is withdrawn and there is no answer',
      connected: false,
      signsInAfterWaits: null,
      limits: [SHORT_MS],
      outcomes: ['no_answer'],
      cards: ['stopped'],
    },
    {
      name: 'a joined card withdrawn by its asker is not a refusal: the call asks its own',
      connected: false,
      signsInAfterWaits: 3,
      limits: [SHORT_MS, LONG_MS],
      outcomes: ['no_answer', 'signed_in'],
      cards: ['stopped', 'completed'],
    },
  ])(
    '$name',
    async ({
      connected,
      signsInAfterWaits,
      losesRight = false,
      limits,
      outcomes,
      cards,
    }) => {
      const { request, cardStatuses } = conversation({
        connected,
        signsInAfterWaits,
        losesRight,
      });

      const requests = Promise.all(
        limits.map((limitMs, index) => request(`call-${index + 1}`, limitMs)),
      );

      await vi.advanceTimersByTimeAsync(SHORT_MS);

      expect(await requests).toEqual(outcomes);
      expect(cardStatuses()).toEqual(cards);
    },
  );
});
