// Conversations with a CLI on the user's computer. Integration over the real AppModule and Postgres, workers on; the desktop app is a client
// of the real command stream, and the test plays the program (`support/desktop.ts`). Run by `pnpm --filter api test:e2e` against a test
// database.

import { randomUUID } from 'node:crypto';
import type { Response } from 'supertest';
import { describe, expect, it } from 'vitest';

import {
  ActionUnavailableErrorSchema,
  CliEventsResponseSchema,
  pluginActionToolName,
  type CliEventsResponse,
  type ConfirmationStatus,
  type HistoryEntry,
} from '@overture-os/contracts';
import { waitFor } from '@overture-os/db/testing';

import { auditOf } from './support/access';
import { expectBody, type ChatApi } from './support/api';
import {
  signInDesktop,
  type FakeDesktop,
  type Happened,
} from './support/desktop';
import {
  ANSWER,
  desktopSuite,
  openCard,
  PROGRAM,
  PROJECT_FOLDER_ID,
  TEST_TIMEOUT_MS,
} from './support/desktop-suite';

/** The plugin «Codex» the migrations ship and its agent. */
const CODEX_PLUGIN_ID = 'd1b38552-79c4-4f09-bdbd-18762bb52109';
const CODEX_AGENT_ID = 'b729dec6-4854-4314-93a5-92bb565924e6';
const TASK = 'Fix the test';
const NEXT = 'And the lint';
const READY = { outcome: 'success', value: { status: 'ready' } } as const;

const COMMAND = {
  callId: randomUUID(),
  name: 'cli_command',
  args: { command: 'npm test' },
} as const;

const STARTED: Happened = {
  kind: 'start',
  model: null,
  effort: null,
  compact: false,
};

const COMMAND_CALLED: Happened = {
  kind: 'answer',
  generationId: 'generation-1',
  text: '',
  calls: [COMMAND],
};

const COMMAND_DONE: Happened = {
  kind: 'result',
  callId: COMMAND.callId,
  outcome: 'success',
  text: 'Passed',
  cut: false,
};

/** A request of the CLI for its command and the user's consent; the card takes the id of the request, so each is new. */
function permission() {
  const requestId = randomUUID();

  const asked: Happened = {
    kind: 'request',
    request: {
      requestId,
      callId: COMMAND.callId,
      kind: 'permission',
      subject: 'command',
      target: COMMAND.args.command,
      session: true,
    },
  };

  const allowed: Happened = {
    kind: 'decision',
    requestId,
    answer: { kind: 'allow' },
  };

  return { requestId, asked, allowed };
}

const COMPLETED: Happened = { kind: 'end', outcome: 'completed' };

/** The computer could not take the words. */
const NOT_TAKEN = {
  outcome: 'success',
  value: { status: 'folder_unavailable' },
} as const;

/** Where the words of a row go. */
interface Place {
  /** Sends the words of the row; returns the conversation of the CLI. */
  put(text: string): Promise<string>;
  /** The user's own message to the CLI. */
  say(id: string, text: string): Promise<unknown>;
  entries(id: string): Promise<HistoryEntry[]>;
}

const ACTION_CALL_ID = randomUUID();

const ACTION_CALLED: Happened = {
  kind: 'action',
  callId: ACTION_CALL_ID,
  name: pluginActionToolName('project_folder', 'run_program'),
  args: PROGRAM,
  action: {
    plugin: { key: 'project_folder', name: 'Project folder' },
    title: 'Run a program',
  },
};

/** The results of the calls, in order. */
const outcomesOf = (entries: readonly HistoryEntry[]): string[] =>
  entries.flatMap((entry) =>
    entry.kind === 'tool_result'
      ? [`${entry.content.callId} ${entry.content.outcome}`]
      : [],
  );

/** The marks and the errors among the entries, in order. */
const eventsOf = (entries: readonly HistoryEntry[]): string[] =>
  entries.flatMap((entry) =>
    entry.kind === 'event' ? [entry.content.event] : [],
  );

const reportsOf = (entries: readonly HistoryEntry[]) =>
  entries.flatMap((entry) =>
    entry.kind === 'child_report' ? [entry.content] : [],
  );

const accepted = (answer: Response): Promise<CliEventsResponse> =>
  expectBody(Promise.resolve(answer), 200, CliEventsResponseSchema);

describe("conversations with a CLI on the user's computer", () => {
  const suite = desktopSuite([CODEX_PLUGIN_ID, PROJECT_FOLDER_ID]);
  const { app, connect, newUser, askFor } = suite;

  /** The user's own conversation; the computer has taken its first message, and then `happened`. */
  async function startTurn(
    desktop: FakeDesktop,
    happened: readonly Happened[] = [STARTED],
  ): Promise<string> {
    const { id } = await desktop.api.createThread();
    await desktop.api.send(id, TASK, { agentId: CODEX_AGENT_ID });
    const command = await desktop.nextWords();

    expect(command.body).toMatchObject({
      messageId: id,
      text: TASK,
      byAgent: false,
      conversation: { conversationId: id, firstPending: true },
    });

    await begin(desktop, command, happened);
    return id;
  }

  /** The assignment the main chat gives to the CLI; the computer has taken it, and then `happened`. */
  async function startAssignment(
    desktop: FakeDesktop,
    happened: readonly Happened[] = [STARTED],
  ): Promise<{ threadId: string; agentId: string }> {
    const threadId = await askFor(desktop, {
      tool: 'start_agent',
      args: { agent: 'Codex', description: 'Fixes the test', prompt: TASK },
    });

    const command = await desktop.nextWords();
    expect(command.body).toMatchObject({ text: TASK, byAgent: true });
    await begin(desktop, command, happened);
    const { conversationId } = command.body.conversation;
    return { threadId, agentId: conversationId };
  }

  /** The computer takes the words, and then `happened`. */
  async function begin(
    desktop: FakeDesktop,
    command: Awaited<ReturnType<FakeDesktop['nextWords']>>,
    happened: readonly Happened[],
  ): Promise<void> {
    const { messageId, conversation } = command.body;

    const { answer } = await desktop.report(conversation.conversationId, [
      { kind: 'message', messageId },
      ...happened,
    ]);

    expect(await accepted(answer)).not.toHaveProperty('refused');
    await desktop.answer(command, READY);
  }

  // Catches: words delivered twice, or standing with an error beside the event that took them, when the answer of the computer and its batch
  //   meet; a message of an agent that was not delivered ends the assignment the CLI still works on.
  it.each<{
    name: string;
    placeOf: (web: ChatApi, desktop: FakeDesktop) => Promise<Place>;
  }>([
    {
      name: 'a message from the queue',
      placeOf: async (web, desktop) => {
        const rootId = await startTurn(desktop);

        return {
          put: async (text) => {
            await web.send(rootId, text);
            return rootId;
          },
          say: (id, text) => web.send(id, text),
          entries: async (id) => (await web.history(id)).entries,
        };
      },
    },
    {
      name: 'the first message of a conversation',
      placeOf: async (web, desktop) => ({
        put: async (text) => {
          const { id } = await desktop.api.createThread();
          await desktop.api.send(id, text, { agentId: CODEX_AGENT_ID });
          return id;
        },
        say: (id, text) => web.send(id, text),
        entries: async (id) => (await web.history(id)).entries,
      }),
    },
    {
      name: 'a message of the agent above during the turn',
      placeOf: async (web, desktop) => {
        const { threadId, agentId } = await startAssignment(desktop);

        return {
          put: async (message) => {
            const request = `Tell the CLI ${randomUUID()}`;
            const args = { agentId, message };

            suite.replies.on(request, { text: ANSWER }, [
              { calls: [{ tool: 'message_agent', args }] },
            ]);

            await web.send(threadId, request);
            return agentId;
          },
          say: (id, text) => web.sendToAgent(id, text),
          entries: async (id) => (await web.agentPage(id)).entries,
        };
      },
    },
  ])(
    'takes words once or closes them with an error: $name',
    async ({ placeOf }) => {
      const { web, desktop } = await newUser();
      const place = await placeOf(web, desktop);

      /** The next words come only after the step has done with those before. */
      const settle = async (id: string) => {
        await place.say(id, NEXT);
        await begin(desktop, await desktop.nextWords(), []);
      };

      /** How many entries hold the words, and the errors of the conversation. */
      const read = async (id: string, text: string) => {
        const entries = await place.entries(id);

        const held = entries.filter((entry) =>
          JSON.stringify(entry.content).includes(text),
        );

        return { times: held.length, errors: eventsOf(entries) };
      };

      const taken = `Taken ${randomUUID()}`;
      const first = await place.put(taken);
      const command = await desktop.nextWords();
      expect(command.body.text).toContain(taken);

      const event: Happened = {
        kind: 'message',
        messageId: command.body.messageId,
      };

      await accepted((await desktop.report(first, [event])).answer);
      await desktop.answer(command, NOT_TAKEN);
      await settle(first);
      expect(await read(first, taken)).toEqual({ times: 1, errors: [] });

      const lost = `Lost ${randomUUID()}`;
      const second = await place.put(lost);
      const late = await desktop.nextWords();
      const { messageId } = late.body;
      await desktop.answer(late, NOT_TAKEN);

      const closed = await waitFor(
        () => read(second, lost),
        ({ errors }) => errors.length > 0,
        'the error of the words',
      );

      expect(closed).toMatchObject({ times: 1, errors: [expect.any(String)] });

      const { answer } = await desktop.report(second, [
        { kind: 'message', messageId },
      ]);

      expect(await accepted(answer)).toMatchObject({ refused: messageId });
      await settle(second);
      expect(await read(second, lost)).toEqual(closed);
    },
    TEST_TIMEOUT_MS,
  );

  // Catches: events taken from a client that does not lead the conversation or for a deleted one, a card answered past the computer, a message
  //   accepted for a computer that is away.
  it(
    'obeys only its computer',
    async () => {
      const { web, desktop } = await newUser();
      const other = await connect(await signInDesktop(app, web.session));
      const { desktop: stranger } = await newUser();
      const id = await startTurn(desktop);
      const { requestId, asked, allowed } = permission();

      const refusal = async (refused: Promise<Response>) =>
        (await expectBody(refused, 409, ActionUnavailableErrorSchema)).reason;

      await accepted(
        (await desktop.report(id, [COMMAND_CALLED, asked])).answer,
      );

      for (const computer of [other, stranger]) {
        const { body, answer } = await computer.report(id, [COMPLETED]);
        expect(answer.status).toBe(410);
        const path = `/desktop/conversations/${id}/events`;
        expect((await web.raw('post', path, body)).status).toBe(403);
      }

      const { decisionId } = await openCard(web, id);
      expect(decisionId).toBe(requestId);

      for (const client of [web, other.api, desktop.api]) {
        expect(
          await refusal(
            client.raw('post', `/decisions/${decisionId}`, { approve: true }),
          ),
        ).toBe('other_desktop');
      }

      await accepted(
        (await desktop.report(id, [allowed, COMMAND_DONE])).answer,
      );

      const { decisions, entries } = await web.history(id);
      expect(decisions).toMatchObject([{ decisionId, status: 'resolved' }]);
      expect(outcomesOf(entries)).toEqual([`${COMMAND.callId} success`]);

      await web.interrupt(id);
      expect(desktop.stops).toEqual([id]);
      desktop.close();

      await waitFor(
        () => web.history(id),
        ({ chat }) => chat.cli?.offline === true,
        'the closed stream of the computer',
      );

      expect(
        await refusal(
          web.raw('post', `/threads/${id}/messages`, {
            text: NEXT,
            sendKey: randomUUID(),
          }),
        ),
      ).toBe('desktop_offline');

      expect((await web.history(id)).pending).toEqual([]);
      expect([other.words, other.stops]).toEqual([[], []]);

      await web.deleteThread(id);
      expect((await desktop.report(id, [COMPLETED])).answer.status).toBe(410);
    },
    TEST_TIMEOUT_MS,
  );

  // Catches: a turn closed while the app that runs it only lost its connection, or shown as running for ever when the app is gone, its
  //   assignment hanging with it; a batch repeated after a lost answer written twice; an open call run by the platform or closed as if its
  //   end were known.
  it.each<{
    name: string;
    isOwn?: true;
    happened: Happened[];
    outcomes: string[];
    cards: ConfirmationStatus[];
  }>([
    {
      name: 'a message no program has got',
      happened: [],
      outcomes: [],
      cards: [],
    },
    {
      name: 'an open command of the CLI',
      happened: [STARTED, COMMAND_CALLED, permission().asked],
      outcomes: [`${COMMAND.callId} unknown`],
      cards: ['cancelled'],
    },
    {
      name: "an open command in the user's own conversation",
      isOwn: true,
      happened: [STARTED, COMMAND_CALLED, permission().asked],
      outcomes: [`${COMMAND.callId} unknown`],
      cards: ['cancelled'],
    },
    {
      name: 'an open action of a plugin',
      happened: [STARTED, ACTION_CALLED],
      outcomes: [`${ACTION_CALL_ID} unknown`],
      cards: [],
    },
  ])(
    'closes what another run of the app left: $name',
    async ({ isOwn, happened, outcomes, cards }) => {
      const { web, desktop } = await newUser();

      const { threadId, agentId } = isOwn
        ? { threadId: null, agentId: await startTurn(desktop, happened) }
        : await startAssignment(desktop, happened);

      const read = () =>
        threadId === null ? web.history(agentId) : web.agentPage(agentId);

      desktop.close();
      await desktop.reopen();

      const { body, answer } = await desktop.report(agentId, [
        {
          kind: 'answer',
          generationId: randomUUID(),
          text: 'Looking',
          calls: [],
        },
      ]);

      const path = `/desktop/conversations/${agentId}/events`;
      const first = await accepted(answer);
      const repeated = await desktop.api.raw('post', path, body);
      expect(await accepted(repeated)).toEqual(first);

      const alive = (await read()).entries;
      expect([eventsOf(alive), outcomesOf(alive)]).toEqual([[], []]);

      await desktop.relaunch();

      if (threadId !== null) {
        const { entries } = await waitFor(
          () => web.history(threadId),
          (view) => reportsOf(view.entries).length > 0,
          'the report of the lost assignment',
        );

        expect(reportsOf(entries)).toMatchObject([
          { status: 'failed', reason: 'turn_lost' },
        ]);
      }

      const closed = await read();

      const answers = closed.entries.filter(
        (entry) =>
          entry.kind === 'model_answer' && entry.content.text === 'Looking',
      );

      expect(answers).toHaveLength(1);
      expect(outcomesOf(closed.entries)).toEqual(outcomes);

      expect(
        eventsOf(closed.entries).filter((event) => event === 'interrupted'),
      ).toHaveLength(1);

      expect(closed.decisions.map(({ status }) => status)).toEqual(cards);
    },
    TEST_TIMEOUT_MS,
  );

  // Catches: a stop that leaves no mark or two, loses a result, a decision or an audit record of what the program did before it heard of the
  //   stop, or is over before the computer has told everything.
  it(
    'stops an assignment without its computer and writes the rest after the mark',
    async () => {
      const { web, desktop } = await newUser();
      const { agentId } = await startAssignment(desktop);
      const { asked, allowed } = permission();

      await accepted(
        (await desktop.report(agentId, [COMMAND_CALLED, asked, ACTION_CALLED]))
          .answer,
      );

      desktop.close();
      await web.stopAgent(agentId);
      const stopped = await web.agentPage(agentId);
      expect(stopped.decisions).toMatchObject([{ status: 'cancelled' }]);

      expect(stopped.entries.at(-1)).toMatchObject({
        kind: 'event',
        content: { event: 'stopped' },
      });

      await desktop.reopen();

      const tell = async (
        happened: readonly Happened[],
        said?: { stopDone: true },
      ) => accepted((await desktop.report(agentId, happened, said)).answer);

      expect(await tell([allowed])).toMatchObject({ stop: true });

      await tell([
        COMMAND_DONE,
        {
          kind: 'result',
          callId: ACTION_CALL_ID,
          outcome: 'success',
          text: 'done',
          cut: false,
        },
      ]);

      const messageId = randomUUID();
      const end: Happened = { kind: 'end', outcome: 'interrupted' };

      expect(
        await tell([{ kind: 'message', messageId }, end], { stopDone: true }),
      ).toMatchObject({ refused: messageId, stop: true });

      expect(await tell([end], { stopDone: true })).not.toHaveProperty('stop');

      const { agent, entries } = await web.agentPage(agentId);
      expect(agent.status).toBe('stopped');

      expect(entries.map(({ kind }) => kind)).toEqual([
        'task',
        'model_answer',
        'action_call',
        'event',
        'tool_result',
        'tool_result',
      ]);

      expect(outcomesOf(entries)).toEqual([
        `${COMMAND.callId} success`,
        `${ACTION_CALL_ID} success`,
      ]);

      const { pool } = suite.harness;

      // No client is shown the entry of a decision.
      const { rows } = await pool.query<{ content: object }>(
        "SELECT content FROM app.messages WHERE conversation_id = $1 AND kind = 'tool_decision'",
        [agentId],
      );

      expect(rows).toMatchObject([
        { content: { callId: COMMAND.callId, approved: true } },
      ]);

      expect(
        await auditOf(pool, {
          kind: 'plugin_action_call',
          objectType: 'tool',
          actors: [web.session.id],
        }),
      ).toMatchObject([
        {
          objectId: 'plugin:project_folder/run_program',
          outcome: 'success',
        },
      ]);
    },
    TEST_TIMEOUT_MS,
  );
});
