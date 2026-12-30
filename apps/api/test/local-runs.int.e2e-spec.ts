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
  PluginKeySchema,
} from '@overture-os/contracts';
import { waitFor } from '@overture-os/db/testing';
import { RuntimeWorkers } from '@overture-os/runtime';
import { describe, expect, it } from 'vitest';
import { expectBody, untilAnswered } from './support/api';
import { type FakeDesktop, signInDesktop } from './support/desktop';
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
  startProgram,
  TEST_TIMEOUT_MS,
} from './support/desktop-suite';
import { BUILTIN } from './support/library';

describe("calls that run on the user's computer", () => {
  const suite = desktopSuite([PROJECT_FOLDER_ID]);
  const { app, connect, newUser, askFor } = suite;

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
    const { rows } = await suite.harness.pool.query<{ line: string }>(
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
      suite.harness.model.script({ task: prompt }, [{ calls: [call] }], {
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
        const { rows } = await suite.harness.pool.query<{ kind: string }>(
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
      expect(JSON.stringify(suite.harness.model.calls)).not.toContain(
        installationId,
      );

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

      // The call stays sent and without a result
      await app.get(RuntimeWorkers).stop();
      expect(await outcomes()).toEqual([]);
      const again = await suite.restart(() => connect(desktop.session));

      await untilAnswered(web, threadId, ANSWER);
      expect(await outcomes()).toEqual(['unknown']);
      expect(again.actions).toEqual([]);
    },
    TEST_TIMEOUT_MS,
  );
});
