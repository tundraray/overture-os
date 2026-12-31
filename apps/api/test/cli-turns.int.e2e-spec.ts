// Turns of a CLI on the user's computer. Integration over the real AppModule and Postgres, workers on; the desktop app is a client of the
// real command stream, and the test plays the program with recorded events (`support/desktop.ts`). Run by `pnpm --filter api test:e2e`
// against a test database.
//
// Proven elsewhere and not repeated here:
// - unit `cli-step.spec.ts`: what a step does with each end of a turn, a late message, a card and an action;
// - unit `desktop-turns.spec.ts`: whose events a turn takes, step by step;
// - unit specs of `apps/desktop/src/main/cli`: how a program's own stream becomes these events.

import { randomUUID } from 'node:crypto';
import type { Response } from 'supertest';
import { describe, expect, it } from 'vitest';

import {
  ActionUnavailableErrorSchema,
  ASK_USER_TOOL,
  CliTurnEventsResponseSchema,
  type CliEvent,
  type CliRequest,
  type CliTurn,
  type HistoryEntry,
} from '@overture-os/contracts';
import { waitFor } from '@overture-os/db/testing';

import { expectBody, untilAnswered, type ChatApi } from './support/api';
import { signInDesktop, type FakeDesktop } from './support/desktop';
import {
  ANSWER,
  callOf,
  desktopSuite,
  NEXT_ANSWER,
  NEXT_MESSAGE,
  openCard,
  PROGRAM,
  PROGRAM_DONE,
  PROJECT_FOLDER_ID,
  TEST_TIMEOUT_MS,
} from './support/desktop-suite';

/** The plugin «Codex» the migrations ship and its agent. */
const CODEX_PLUGIN_ID = 'd1b38552-79c4-4f09-bdbd-18762bb52109';
const CODEX_AGENT_ID = 'b729dec6-4854-4314-93a5-92bb565924e6';
const TASK = 'Fix the test';
const QUEUED = 'And the lint';
/** A step this long leaves a turn after three seconds: it keeps the last thirty for its writes. */
const SHORT_STEP_MS = 33_000;

const COMMAND = {
  callId: 'command-1',
  name: 'cli_command',
  args: { command: 'npm test' },
} as const;

const COMMAND_CALLED: CliEvent = {
  number: 1,
  kind: 'answer',
  generationId: 'generation-1',
  text: '',
  calls: [COMMAND],
};

const COMMAND_DONE: CliEvent = {
  number: 2,
  kind: 'result',
  callId: COMMAND.callId,
  outcome: 'success',
  text: 'Passed',
  cut: false,
};

const PERMISSION: CliRequest = {
  requestId: 'request-1',
  callId: COMMAND.callId,
  kind: 'permission',
  subject: 'command',
  target: COMMAND.args.command,
  session: true,
};

/** A child another agent set to work is refused every permission, but its plan still waits for the user. */
const PLAN: CliRequest = {
  requestId: PERMISSION.requestId,
  callId: COMMAND.callId,
  kind: 'plan',
  text: 'Run the tests',
};

const ALLOWED = { requestId: PERMISSION.requestId, answer: { kind: 'allow' } };
const { tool: action, args } = callOf('run_program', PROGRAM);

const ACTION: CliRequest = {
  requestId: 'request-2',
  callId: 'action-1',
  kind: 'action',
  action,
  args,
};

const NO_REQUESTS = { requests: [] };

/** A question of the main agent, which waits for the user on its card. */
const QUESTION = {
  tool: ASK_USER_TOOL,
  args: {
    steps: [
      {
        kind: 'choice',
        id: 'period',
        header: 'Period',
        question: 'Which period?',
        options: [
          { label: 'Week', description: 'The last week' },
          { label: 'Month', description: 'The last month' },
        ],
      },
    ],
  },
};

/** The end of the turn whose program got all the messages of the command. */
const endOf = (
  { messages }: CliTurn,
  number: number,
  outcome: 'completed' | 'interrupted' = 'completed',
): CliEvent => ({
  number,
  kind: 'end',
  outcome,
  messageIds: messages.map(({ id }) => id),
});

const textsOf = ({ messages }: Pick<CliTurn, 'messages'>): string[] =>
  messages.map(({ text }) => text);

const outcomesOf = (
  entries: readonly HistoryEntry[],
  callId: string,
): string[] =>
  entries.flatMap((entry) =>
    entry.kind === 'tool_result' && entry.content.callId === callId
      ? [entry.content.outcome]
      : [],
  );

/** The number of the last event the server has accepted. */
const acceptedOf = async (reported: Promise<Response>): Promise<number> =>
  (await expectBody(reported, 200, CliTurnEventsResponseSchema)).accepted;

/** A conversation with a CLI: its own or one inside the main conversation `threadId`. */
interface Started {
  readonly threadId: string;
  readonly turn: CliTurn;
}

describe("turns of a CLI on the user's computer", () => {
  const suite = desktopSuite([PROJECT_FOLDER_ID, CODEX_PLUGIN_ID]);
  const { app, connect, newUser, askFor, restart } = suite;

  /** The user writes to the CLI himself. */
  async function startOwn(desktop: FakeDesktop): Promise<Started> {
    const { id } = await desktop.api.createThread();
    await desktop.api.send(id, TASK, { agentId: CODEX_AGENT_ID });
    return { threadId: id, turn: await desktop.nextTurn() };
  }

  /** The main agent hands the work to the CLI. */
  async function startAssigned(desktop: FakeDesktop): Promise<Started> {
    const threadId = await askFor(desktop, {
      tool: 'start_agent',
      args: { agent: 'Codex', description: 'Fixes the test', prompt: TASK },
    });

    return { threadId, turn: await desktop.nextTurn() };
  }

  const isOwn = ({ threadId, turn }: Started): boolean =>
    turn.conversationId === threadId;

  const viewOf = async (api: ChatApi, started: Started) =>
    isOwn(started)
      ? api.history(started.threadId)
      : api.agentPage(started.turn.conversationId);

  const write = (
    api: ChatApi,
    started: Started,
    text: string,
  ): Promise<Response> =>
    api.raw(
      'post',
      `/${isOwn(started) ? 'threads' : 'agents'}/${started.turn.conversationId}/messages`,
      { text, sendKey: randomUUID() },
    );

  // Catches: a batch repeated after a lost answer written twice, and the next step running an open call of the CLI as a tool of the platform.
  it(
    'takes each event once, whatever step gets it, and runs no call of the CLI',
    async () => {
      const { desktop } = await newUser();
      const { threadId, turn } = await startOwn(desktop);
      const called = { events: [COMMAND_CALLED], ...NO_REQUESTS };
      expect(await acceptedOf(desktop.report(turn, called))).toBe(1);
      expect(await acceptedOf(desktop.report(turn, called))).toBe(1);

      await desktop.api.send(threadId, QUEUED);
      const next = await desktop.nextTurn();
      expect([next.turnId, next.start]).toEqual([turn.turnId, undefined]);
      expect(textsOf(next)).toEqual([TASK, QUEUED]);

      const answered: CliEvent = {
        number: 3,
        kind: 'answer',
        generationId: 'generation-2',
        text: 'Done',
        calls: [],
      };

      const events = [COMMAND_CALLED, COMMAND_DONE, answered, endOf(next, 4)];

      expect(
        await acceptedOf(desktop.report(next, { events, ...NO_REQUESTS })),
      ).toBe(4);

      const { entries } = await desktop.api.history(threadId);

      expect(entries.map(({ kind }) => kind)).toEqual([
        'task',
        'model_answer',
        'user_message',
        'tool_result',
        'model_answer',
      ]);

      expect(outcomesOf(entries, COMMAND.callId)).toEqual(['success']);
    },
    TEST_TIMEOUT_MS,
  );

  // Catches: a decision, a message or events taken from a client that is not the conversation's computer, or an action that goes to another one,
  //   also after the main conversation went on in the web; events taken after the end of the turn.
  it.each<{
    name: string;
    start: (desktop: FakeDesktop, web: ChatApi) => Promise<Started>;
  }>([
    { name: 'its own conversation', start: startOwn },
    {
      name: 'an assignment whose main conversation went on in the web',
      start: async (desktop, web) => {
        const started = await startAssigned(desktop);
        await web.send(started.threadId, NEXT_MESSAGE);
        await untilAnswered(web, started.threadId, NEXT_ANSWER);
        return started;
      },
    },
  ])(
    'obeys only its computer: $name',
    async ({ start }) => {
      const { web, desktop } = await newUser();
      const other = await connect(await signInDesktop(app, web.session));
      const { desktop: stranger } = await newUser();
      const started = await start(desktop, web);
      const { threadId, turn } = started;

      const refusal = async (refused: Promise<Response>) =>
        (await expectBody(refused, 409, ActionUnavailableErrorSchema)).reason;

      await desktop.report(turn, {
        events: [COMMAND_CALLED],
        requests: [PLAN],
      });

      const { decisionId } = await openCard(desktop.api, threadId);
      const end = { events: [endOf(turn, 2)], ...NO_REQUESTS };

      for (const computer of [other, stranger]) {
        expect((await computer.report(turn, end)).status).toBe(410);
      }

      expect(await refusal(write(web, started, QUEUED))).toBe(
        'desktop_required',
      );

      expect(await refusal(write(other.api, started, QUEUED))).toBe(
        'other_desktop',
      );

      expect((await viewOf(web, started)).pending).toEqual([]);
      expect(desktop.answers).toEqual([]);

      for (const client of [web, other.api]) {
        expect(
          await refusal(
            client.raw('post', `/decisions/${decisionId}`, { approve: true }),
          ),
        ).toBe('other_desktop');
      }

      expect(await desktop.api.decide(decisionId, { approve: true })).toEqual({
        outcome: 'resolved',
      });

      await waitFor(
        () => desktop.answers.length,
        (count) => count > 0,
        'the decision on the computer',
      );

      expect(desktop.answers).toMatchObject([ALLOWED]);

      await desktop.report(turn, {
        events: [COMMAND_DONE],
        requests: [ACTION],
      });

      const command = await desktop.received('run_program');

      expect(command.body).toMatchObject({
        args: PROGRAM,
        placeId: turn.placeId,
      });

      await desktop.answer(command, PROGRAM_DONE);

      await waitFor(
        () => desktop.answers.length,
        (count) => count > 1,
        'the outcome of the action',
      );

      expect(desktop.answers[1]).toMatchObject({
        requestId: ACTION.requestId,
        answer: { kind: 'action', outcome: 'success' },
      });

      expect([other.turns, other.answers, other.actions]).toEqual([[], [], []]);

      const last = { events: [endOf(turn, 3)], ...NO_REQUESTS };
      expect(await acceptedOf(desktop.report(turn, last))).toBe(3);
      const late = { events: [endOf(turn, 4)], ...NO_REQUESTS };
      expect((await desktop.report(turn, late)).status).toBe(410);
    },
    TEST_TIMEOUT_MS,
  );

  // Catches: a stop that leaves the turn open, is lost with a restart of the server, or lets a message from the queue go to the CLI by itself.
  //   The rows close the turn in different places: the end of the task, a step whose computer went silent, the step after a restart.
  it.each<{
    name: string;
    start: (desktop: FakeDesktop) => Promise<Started>;
    stop: (
      web: ChatApi,
      desktop: FakeDesktop,
      started: Started,
    ) => Promise<void>;
    command: string;
  }>([
    {
      name: 'with its main conversation',
      start: startAssigned,
      stop: async (web, desktop, { threadId }) => {
        const message = `Ask me ${randomUUID()}`;
        suite.replies.on(message, { text: ANSWER }, [{ calls: [QUESTION] }]);
        await desktop.api.send(threadId, message);
        await openCard(web, threadId, threadId);
        await web.interrupt(threadId);
      },
      command: 'interrupted',
    },
    {
      name: 'while its computer sends no end',
      start: startOwn,
      stop: async (web, desktop, { threadId }) => {
        await web.interrupt(threadId);
        await desktop.nextTurn(({ stop }) => stop);
        desktop.close();
        await desktop.reopen();
      },
      command: 'unknown',
    },
    {
      name: 'while the server restarts',
      start: startOwn,
      stop: async (web, desktop, { threadId, turn }) => {
        await web.interrupt(threadId);
        await desktop.nextTurn(({ stop }) => stop);
        await restart(() => desktop.reopen());
        await desktop.nextTurn(({ stop }) => stop);
        const end = endOf(turn, 2, 'interrupted');

        await acceptedOf(
          desktop.report(turn, { events: [end], ...NO_REQUESTS }),
        );
      },
      command: 'interrupted',
    },
  ])(
    'is over after a stop $name',
    async ({ start, stop, command }) => {
      const { web, desktop } = await newUser();
      const started = await start(desktop);
      const { threadId, turn } = started;

      await desktop.report(turn, {
        events: [COMMAND_CALLED],
        requests: [PLAN],
      });

      await openCard(desktop.api, threadId, turn.conversationId);
      expect((await write(desktop.api, started, QUEUED)).status).toBe(202);

      await stop(web, desktop, started);

      const { entries, pending, delayed, decisions } = await waitFor(
        () => viewOf(web, started),
        // The two lists are separate reads: one answer may still show the message in both.
        (view) => view.delayed.length > 0 && view.pending.length === 0,
        'the message kept aside',
      );

      expect(delayed).toMatchObject([{ text: QUEUED, refusal: 'interrupted' }]);
      expect(pending).toEqual([]);
      expect(decisions.filter(({ status }) => status === 'open')).toEqual([]);
      expect(outcomesOf(entries, COMMAND.callId)).toEqual([command]);
      const late = { events: [endOf(turn, 3)], ...NO_REQUESTS };
      expect((await desktop.report(turn, late)).status).toBe(410);

      // The next message starts a turn of its own, without the one kept aside
      expect((await write(desktop.api, started, NEXT_MESSAGE)).status).toBe(
        202,
      );

      const next = await desktop.nextTurn(({ start }) => start !== undefined);
      expect(textsOf(next)).toEqual([NEXT_MESSAGE]);
      const end = { events: [endOf(next, 1)], ...NO_REQUESTS };
      expect(await acceptedOf(desktop.report(next, end))).toBe(1);
    },
    TEST_TIMEOUT_MS,
  );

  // Catches: an action that ran before a restart of the server and runs again.
  it(
    'an action sent before a restart is not sent again and ends unknown',
    async () => {
      const { desktop } = await newUser();
      const { threadId, turn } = await startOwn(desktop);
      await desktop.report(turn, { events: [], requests: [ACTION] });
      await desktop.received('run_program');
      await restart(() => desktop.reopen());

      await waitFor(
        () => desktop.answers.length,
        (count) => count > 0,
        'the outcome of the action on the computer',
      );

      expect(desktop.answers).toMatchObject([
        {
          requestId: ACTION.requestId,
          answer: { kind: 'action', outcome: 'unknown' },
        },
      ]);

      // Nothing runs for a turn that is over
      const end = { events: [endOf(turn, 1)], ...NO_REQUESTS };
      expect(await acceptedOf(desktop.report(turn, end))).toBe(1);
      expect(desktop.actions).toHaveLength(1);
      const { entries } = await desktop.api.history(threadId);
      expect(outcomesOf(entries, ACTION.callId)).toEqual(['unknown']);
    },
    TEST_TIMEOUT_MS,
  );

  // Catches: a CLI started a second time, a card lost or asked twice, and a message given to the CLI past an open card, when the server restarts
  //   and when the time of a step ends. Last in the file: it leaves the app with short steps.
  it(
    'goes on with its card and its queue after a restart and the end of a step',
    async () => {
      const { desktop } = await newUser();
      const { threadId, turn } = await startOwn(desktop);

      await desktop.report(turn, {
        events: [COMMAND_CALLED],
        requests: [PERMISSION],
      });

      const { decisionId } = await openCard(desktop.api, threadId);
      await desktop.api.send(threadId, QUEUED);

      await restart(() => desktop.reopen(), { stepMs: SHORT_STEP_MS });
      // The first step attaches after the restart, the second after the time of the first
      await desktop.nextTurn();
      await desktop.nextTurn();

      expect(await openCard(desktop.api, threadId)).toMatchObject({
        decisionId,
      });

      const { pending } = await desktop.api.history(threadId);
      expect(pending).toMatchObject([{ text: QUEUED }]);
      expect(new Set(desktop.turns.flatMap(textsOf))).toEqual(new Set([TASK]));

      await desktop.api.decide(decisionId, { approve: true });

      const next = await desktop.nextTurn(
        ({ messages }) => messages.length > 1,
      );

      expect(textsOf(next)).toEqual([TASK, QUEUED]);
      expect(desktop.answers).toMatchObject([ALLOWED]);

      expect(new Set(desktop.turns.map(({ turnId }) => turnId))).toEqual(
        new Set([turn.turnId]),
      );

      expect(desktop.turns.filter(({ start }) => start)).toHaveLength(1);
      const events = [COMMAND_DONE, endOf(next, 3)];

      expect(
        await acceptedOf(desktop.report(next, { events, ...NO_REQUESTS })),
      ).toBe(3);
    },
    TEST_TIMEOUT_MS,
  );
});
