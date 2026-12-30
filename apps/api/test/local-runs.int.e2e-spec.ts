// Calls of the shipped plugin «Project folder» that run on the user's computer. Integration over the real AppModule and Postgres, workers on,
// scripted model; the desktop app is a client of the real command stream (`support/desktop.ts`). Run by `pnpm --filter api test:e2e` against a
// test database.
//
// Proven elsewhere and not repeated here:
// - unit `desktop-actions.spec.ts`: a command is written once and closes once; a late answer or one of another installation is refused;
// - unit `call-address.spec.ts`: which computer a call goes to;
// - unit `action-check.spec.ts`: when an action runs, asks the user or is refused.

import { randomUUID } from 'node:crypto';
import type { ScriptedToolCall } from '@overture-os/agents/testing';
import {
  ActionUnavailableErrorSchema,
  type Confirmation,
  PluginKeySchema,
  pluginActionToolName,
  type ProjectFolderAction,
  type ProjectFolderArgs,
} from '@overture-os/contracts';
import { waitFor } from '@overture-os/db/testing';
import {
  type CancelTimer,
  type Clock,
  RuntimeWorkers,
  systemClock,
} from '@overture-os/runtime';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { removeRunRows } from './support/access';
import { type ChatApi, expectBody, untilAnswered } from './support/api';
import { chatReplies } from './support/chat-replies';
import {
  appOfBoot,
  createTestApp,
  type TestApp,
} from './support/createTestApp';
import {
  type FakeDesktop,
  openDesktop,
  signInDesktop,
} from './support/desktop';
import {
  BUILTIN,
  type ConversationsSetup,
  conversationsSetup,
  setPluginEnabled,
} from './support/library';
import { createProject } from './support/projects';
import { seedSuperAdmin } from './support/session';

const TEST_TIMEOUT_MS = 120_000;
/** The plugin the migrations ship. */
const PLUGIN_ID = 'ba36af45-0c0f-4d6d-86bb-e4b472ad8db6';
const ANSWER = 'The work is over.';
const NEXT_MESSAGE = 'Go on, please';
const NEXT_ANSWER = 'Going on.';
const PROGRAM = { command: 'node report.js' };
const PROGRAM_DONE = {
  outcome: 'success',
  value: { exitCode: 0, output: 'done' },
} as const;

let harness: TestApp;
const app = appOfBoot(() => harness);

function callOf<Action extends ProjectFolderAction>(
  action: Action,
  args: ProjectFolderArgs<Action>,
): ScriptedToolCall {
  return {
    tool: pluginActionToolName(PluginKeySchema.enum.project_folder, action),
    args,
  };
}

/** The system clock whose timers start only once `start` resolves: an app booted on it takes no step before. */
function clockFrom(start: Promise<void>): Clock {
  return {
    now: () => systemClock.now(),
    setTimer: (ms, callback) => {
      let cancelled = false;
      let cancel: CancelTimer | undefined;
      void start.then(() => {
        if (!cancelled) cancel = systemClock.setTimer(ms, callback);
      });
      return () => {
        cancelled = true;
        cancel?.();
      };
    },
  };
}

/** Waits for the one open card of the conversation, its subagents' included, as this client reads it. */
async function openCard(api: ChatApi, threadId: string): Promise<Confirmation> {
  const { decisions } = await waitFor(
    () => api.history(threadId),
    (view) => view.decisions.some(({ status }) => status === 'open'),
    'the open card of the call',
  );
  const [card, ...others] = decisions;
  if (card === undefined || others.length > 0)
    throw new Error(`Expected one card, got ${decisions.length}`);
  return card;
}

/** Allows the program on its card and waits until the computer has the command. */
async function startProgram(desktop: FakeDesktop, threadId: string) {
  const card = await openCard(desktop.api, threadId);
  expect(await desktop.api.decide(card.decisionId, { approve: true })).toEqual({
    outcome: 'resolved',
  });
  return { card, command: await desktop.received('run_program') };
}

describe("calls that run on the user's computer", () => {
  let setup: ConversationsSetup | undefined;
  let replies: ReturnType<typeof chatReplies>;
  const users: string[] = [];
  const desktops: FakeDesktop[] = [];

  beforeAll(async () => {
    harness = await createTestApp({ workers: true });
    harness.model.completeText({ text: 'Conversation title' });
    replies = chatReplies(harness.model);
    replies.on(NEXT_MESSAGE, { text: NEXT_ANSWER });
    const admin = await seedSuperAdmin(app, `e2e-admin-${randomUUID()}`);
    users.push(admin.id);
    setup = await conversationsSetup(app, admin);
  }, TEST_TIMEOUT_MS);

  afterEach(() => {
    for (const desktop of desktops.splice(0)) desktop.close();
  });

  afterAll(async () => {
    if (harness === undefined) return;
    try {
      try {
        await setup?.restore();
      } finally {
        await removeRunRows(harness.pool, {
          models: setup === undefined ? [] : [setup.model],
          roles: setup === undefined ? [] : [setup.roleId],
          users,
        });
      }
    } finally {
      await harness.close();
    }
  }, TEST_TIMEOUT_MS);

  async function connect(
    session: FakeDesktop['session'],
  ): Promise<FakeDesktop> {
    const desktop = await openDesktop(app, session);
    desktops.push(desktop);
    return desktop;
  }

  /** A user with the plugin on: his web client and his computer. */
  async function newUser(): Promise<{ web: ChatApi; desktop: FakeDesktop }> {
    if (setup === undefined) throw new Error('The suite is not set up');
    const web = await setup.newUser();
    users.push(web.session.id);
    await setPluginEnabled(app, web.session, PLUGIN_ID);
    return {
      web,
      desktop: await connect(await signInDesktop(app, web.session)),
    };
  }

  /** A conversation of a new project started on the computer, whose first message the chat answers with the call. */
  async function askFor(
    { api }: FakeDesktop,
    call: ScriptedToolCall,
  ): Promise<string> {
    const message = `Do the work ${randomUUID()}`;
    replies.on(message, { text: ANSWER }, [{ calls: [call] }]);
    const project = await createProject(api, 'Reports');
    const { id } = await api.createThread();
    await api.send(id, message, { projectId: project.id });
    return id;
  }

  // Catches: the web or another computer of the same user that allows a program on this one or closes its card.
  it(
    'only the computer of the call decides on its card',
    async () => {
      const { web, desktop } = await newUser();
      const other = await connect(await signInDesktop(app, web.session));
      const threadId = await askFor(desktop, callOf('run_program', PROGRAM));
      const { decisionId } = await openCard(desktop.api, threadId);

      for (const client of [web, other.api]) {
        expect(await openCard(client, threadId)).toMatchObject({
          decisionId,
          otherDesktop: true,
        });
        for (const approve of [true, false]) {
          const { reason } = await expectBody(
            client.raw('post', `/decisions/${decisionId}`, { approve }),
            409,
            ActionUnavailableErrorSchema,
          );
          expect(reason).toBe('other_desktop');
        }
      }
      const own = await openCard(desktop.api, threadId);
      expect([own.status, own.otherDesktop]).toEqual(['open', undefined]);
      expect(desktop.actions).toEqual([]);

      const { command } = await startProgram(desktop, threadId);
      expect(command.body.args).toEqual(PROGRAM);
      expect((await desktop.answer(command, PROGRAM_DONE)).status).toBe(204);
      await untilAnswered(web, threadId, ANSWER);
      expect(other.actions).toEqual([]);
    },
    TEST_TIMEOUT_MS,
  );

  /** What the audit holds of the user's tool calls, of any kind of record. */
  async function toolRecords(userId: string): Promise<string[]> {
    const { rows } = await harness.pool.query<{ line: string }>(
      `SELECT concat_ws(' ', kind, object_id, outcome, reason) AS line FROM app.audit_events
        WHERE actor = $1 AND object_type = 'tool' ORDER BY at, id`,
      [userId],
    );
    return rows.map(({ line }) => line);
  }

  // Catches: a call that ends without its audit record or with two, a second one written by the late answer of a stopped program included.
  //   The rows close the call in different places: the tools step, the step after an interrupt, the end of a stopped subagent.
  it.each<{
    name: string;
    call: ScriptedToolCall;
    bySubagent?: true;
    end: (desktop: FakeDesktop, threadId: string) => Promise<void>;
    record: string;
  }>([
    {
      name: 'a carried out call',
      call: callOf('run_program', PROGRAM),
      end: async (desktop, threadId) => {
        const { command } = await startProgram(desktop, threadId);
        await desktop.answer(command, PROGRAM_DONE);
      },
      record: 'plugin_action_call plugin:project_folder/run_program success',
    },
    {
      name: 'a refused call',
      call: callOf('read_file', { path: 'report.csv' }),
      end: async (desktop) => {
        await desktop.answer(await desktop.received('read_file'), {
          outcome: 'refused',
          reason: 'folder_unavailable',
        });
      },
      record:
        'plugin_action_call plugin:project_folder/read_file refused folder_unavailable',
    },
    {
      name: 'a stopped call',
      call: callOf('run_program', PROGRAM),
      end: async (desktop, threadId) => {
        const { command } = await startProgram(desktop, threadId);
        await desktop.api.interrupt(threadId);
        await desktop.stopped(command);
        const late = await desktop.answer(command, PROGRAM_DONE);
        expect(late.status).toBe(404);
      },
      record:
        'plugin_action_call plugin:project_folder/run_program interrupted',
    },
    {
      name: 'a call of a stopped subagent',
      call: callOf('run_program', PROGRAM),
      bySubagent: true,
      end: async (desktop, threadId) => {
        const { card, command } = await startProgram(desktop, threadId);
        expect(card.agentId).not.toBe(threadId);
        await desktop.api.stopAgent(card.agentId);
        await desktop.stopped(command);
        const late = await desktop.answer(command, PROGRAM_DONE);
        expect(late.status).toBe(404);
      },
      record:
        'plugin_action_call plugin:project_folder/run_program interrupted',
    },
  ])(
    '$name leaves one audit record',
    async ({ call, bySubagent, end, record }) => {
      const { web, desktop } = await newUser();
      const prompt = `Run the program ${randomUUID()}`;
      harness.model.script({ task: prompt }, [{ calls: [call] }], {
        thereafter: { text: 'The program ran.' },
      });
      const threadId = await askFor(
        desktop,
        bySubagent === undefined
          ? call
          : {
              tool: 'start_agent',
              args: {
                agent: BUILTIN.generalPurpose.name,
                description: 'Runs the program',
                prompt,
              },
            },
      );
      await end(desktop, threadId);
      await waitFor(
        () => toolRecords(web.session.id),
        (records) => records.length > 0,
        'the audit record of the call',
      );

      // An answered message proves that every step of the call is over
      await desktop.api.send(threadId, NEXT_MESSAGE);
      await untilAnswered(desktop.api, threadId, NEXT_ANSWER);
      expect(await toolRecords(web.session.id)).toEqual([record]);
    },
    TEST_TIMEOUT_MS,
  );

  // Catches: the number of the user's installation in an answer of the API (a message, a queued or a delayed one, a call, a press, a card),
  //   in the export file, in what the model reads or in the history a fork copies.
  it(
    'the number of the installation stays on the server',
    async () => {
      const { web, desktop } = await newUser();
      const { installationId } = desktop.session;
      const threadId = await askFor(desktop, callOf('run_program', PROGRAM));
      const pressId = randomUUID();

      /** The reads whose answer holds the number. */
      const leaks = async (paths: readonly string[]): Promise<string[]> => {
        const found: string[] = [];
        for (const api of [web, desktop.api])
          for (const path of paths) {
            const { status, text } = await api.raw('get', path);
            expect({ path, status }).toEqual({ path, status: 200 });
            if (text.includes(installationId)) found.push(path);
          }
        return found;
      };
      /** The kinds of the stored entries of a conversation that hold the number. */
      const kindsWithNumber = async (id: string): Promise<string[]> => {
        const { rows } = await harness.pool.query<{ kind: string }>(
          `SELECT DISTINCT kind FROM app.messages
            WHERE conversation_id = $1 AND position($2 in content::text) > 0 ORDER BY kind`,
          [id, installationId],
        );
        return rows.map(({ kind }) => kind);
      };
      const reads = [
        '/auth/me',
        '/threads',
        `/threads/${threadId}`,
        `/threads/${threadId}/history`,
        `/threads/${threadId}/agents`,
        `/plugin-actions?threadId=${threadId}`,
      ];

      // The card is open, one message waits in the queue and one for its time
      await openCard(desktop.api, threadId);
      await desktop.api.send(threadId, NEXT_MESSAGE);
      const delayed = await desktop.api.raw(
        'post',
        `/threads/${threadId}/delayed`,
        {
          text: 'Tomorrow',
          sendAt: new Date(Date.now() + 86_400_000).toISOString(),
        },
      );
      expect(delayed.status).toBe(201);
      expect(delayed.text).not.toContain(installationId);
      const waiting = await web.history(threadId);
      expect([waiting.pending.length, waiting.delayed.length]).toEqual([1, 1]);
      expect(await leaks(reads)).toEqual([]);

      // The call and a press of the plugin's button are over
      const { command } = await startProgram(desktop, threadId);
      await desktop.answer(command, PROGRAM_DONE);
      await untilAnswered(desktop.api, threadId, NEXT_ANSWER);
      const [press] = await Promise.all([
        desktop.api.raw('post', `/threads/${threadId}/actions`, {
          callId: pressId,
          plugin: PluginKeySchema.enum.project_folder,
          action: 'list_changes',
          args: {},
        }),
        desktop.received('list_changes').then((listing) =>
          desktop.answer(listing, {
            outcome: 'success',
            value: { repository: false },
          }),
        ),
      ]);
      expect(press.status).toBe(200);
      expect(press.text).not.toContain(installationId);
      expect(await kindsWithNumber(threadId)).toEqual([
        'action_call',
        'model_answer',
        'task',
        'user_message',
      ]);
      expect(
        await leaks([
          ...reads,
          `/threads/${threadId}/actions/${pressId}`,
          `/threads/${threadId}/export`,
        ]),
      ).toEqual([]);
      expect(JSON.stringify(harness.model.calls)).not.toContain(installationId);

      const fork = await desktop.api.raw('post', `/threads/${threadId}/fork`);
      expect(fork.status).toBe(201);
      expect(fork.text).not.toContain(installationId);
      const { id: forkId } = fork.body as { id: string };
      expect((await web.history(forkId)).entries.length).toBeGreaterThan(1);
      expect(await kindsWithNumber(forkId)).toEqual([]);
    },
    TEST_TIMEOUT_MS,
  );

  // Catches: a program that starts a second time because the server restarted while it ran. The computer is connected before the new server
  //   takes its first step, so nothing but the rule keeps the command from it. Last in the file: it boots the app again.
  it(
    'a program sent before a restart of the server is not sent again',
    async () => {
      const { web, desktop } = await newUser();
      const threadId = await askFor(desktop, callOf('run_program', PROGRAM));
      const { card } = await startProgram(desktop, threadId);
      const outcomes = async () =>
        (await web.history(threadId)).entries.flatMap((entry) =>
          entry.kind === 'tool_result' && entry.content.callId === card.callId
            ? [entry.content.outcome]
            : [],
        );

      // The workers stop before the streams close, so the call stays sent and without a result
      await app.get(RuntimeWorkers).stop();
      expect(await outcomes()).toEqual([]);
      desktop.close();
      await harness.close();

      let start = (): void => undefined;
      const started = new Promise<void>((resolve) => {
        start = resolve;
      });
      harness = await createTestApp({
        workers: true,
        model: harness.model,
        clock: clockFrom(started),
      });
      const again = await connect(desktop.session);
      start();

      await untilAnswered(web, threadId, ANSWER);
      expect(await outcomes()).toEqual(['unknown']);
      expect(again.actions).toEqual([]);
    },
    TEST_TIMEOUT_MS,
  );
});
