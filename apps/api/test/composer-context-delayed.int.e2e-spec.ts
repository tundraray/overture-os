// composer-context / server - API integration of delayed messages (real AppModule + real Postgres, workers on, scripted model,
//   the runtime clock replaced)
// Design Doc: docs/features/composer-context/design-server.md, KD-6, KD-7, Flows 2, 3, Contract Definitions, Invariants 1, 2.
// PRD: docs/features/composer-context/prd.md FR-03 (AC-03.1 .. AC-03.11), NFR-02; DC-7 .. DC-10 of the design.
// Test type: Integration, run by `pnpm --filter api test:e2e` (never in the default `vitest run`).
// Run only against a test database (DATABASE_URL): this config migrates it on load.
//
// Harness as in `schedules-search-memory-schedules.int.e2e-spec.ts`: time is the replaced runtime `CLOCK`, a clock the test sets and
// only moves forward; the test calls the pass directly (`DelayedMessagesService.pass`), and with workers on the background pass also
// runs on its own timer, so a case waits for rows and checks the result, not which pass claimed a term. A restart is `close()` and a
// new `createTestApp()` over the same clock and model. The main chat answers by a marker of the message (`support/chat-replies.ts`).
//
// Budget (part server): Integration 5 (2 here, 3 in `composer-context-server.int.e2e-spec.ts`), E2E 0.
//
// Proven elsewhere and not repeated here:
// - unit `delayed-message.spec.ts`: which claim sends a held row (a gone row never, a refused row only by «send now»), and the
//   refusal each send error leaves (KD-7).
// - `composer-context-server.int.e2e-spec.ts` INT-2: how a send takes and stores the snapshots of its mentions.
// - not automated: a chip that is no longer available at the term (`agent_unavailable`; the refusal mapping is unit-proven, the
//   chip check is the send's own); the files of a delayed message (the harness uploads no files); the model and quota at the term
//   (AC-03.5: the send of the term is the employee's ordinary send).

import { randomUUID } from 'node:crypto';
import { createLatch } from '@overture-os/agents/testing';
import {
  type ConversationView,
  type DelayedMessage,
  DelayedMessageSchema,
  type HistoryEntry,
  LiveEventSchema,
  PromptHistoryResponseSchema,
  SendDelayedResponseSchema,
  ThreadSummarySchema,
  TrackerTaskViewSchema,
} from '@overture-os/contracts';
import { waitFor } from '@overture-os/db/testing';
import { type Clock, systemClock } from '@overture-os/runtime';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DelayedMessagesService } from '../src/chat/delayed/delayed-messages.service';
import {
  allowRole,
  HAIKU_TEST_PRICES,
  removeRunRows,
  runModel,
  useRunModels,
} from './support/access';
import { type ChatApi, chatApi, expectBody, expectError } from './support/api';
import { chatReplies } from './support/chat-replies';
import {
  createTestApp,
  type TestApp,
  type TestAppOptions,
} from './support/createTestApp';
import { pointBuiltinsAt } from './support/library';
import {
  createEmployee,
  seedSuperAdmin,
  type Session,
} from './support/session';
import { openStream, type SseEvent, type SseStream } from './support/sseClient';

const TEST_TIMEOUT_MS = 180_000;
const DEFAULT_MODEL = runModel('claude-haiku-5-5');

/** A clock whose `now` the test sets; timers are the system's. */
interface SettableClock extends Clock {
  set(now: Date): void;
}

function settableClock(start: Date): SettableClock {
  let current = start;
  return {
    now: () => current,
    setTimer: (ms, callback) => systemClock.setTimer(ms, callback),
    set: (now) => {
      current = now;
    },
  };
}

/** Every case lives on a day of its own; the clock only moves forward. */
const clock = settableClock(new Date('2031-01-06T08:00:00Z'));
const at = (iso: string): Date => new Date(iso);

let harness: TestApp;

/**
 * The app of the current boot: INT-5 restarts the app, and the closures the setup helpers keep reach whichever app is up
 * through this, never the closed one.
 */
const currentApp = new Proxy({} as TestApp['app'], {
  get: (_target, property) => {
    const value: unknown = Reflect.get(harness.app, property);
    return typeof value === 'function' ? value.bind(harness.app) : value;
  },
});

function appOptions(): TestAppOptions {
  return {
    workers: true,
    clock,
    ...(harness === undefined ? {} : { model: harness.model }),
  };
}

/** The pass the runtime runs on its timer, called directly. */
function pass(): Promise<boolean> {
  return harness.app.get(DelayedMessagesService).pass();
}

type EmployeeEntry = Extract<HistoryEntry, { kind: 'task' | 'user_message' }>;

function employeeEntries(view: ConversationView): EmployeeEntry[] {
  return view.entries.filter(
    (entry): entry is EmployeeEntry =>
      entry.kind === 'task' || entry.kind === 'user_message',
  );
}

function texts(view: ConversationView): string[] {
  return employeeEntries(view).map((entry) => entry.content.text);
}

/** Waits until the conversation is free with `count` messages of the employee, the last answered. */
function untilIdle(
  api: ChatApi,
  threadId: string,
  count: number,
): Promise<ConversationView> {
  return waitFor(
    () => api.history(threadId),
    (view) =>
      view.chat.status === 'idle' &&
      view.pending.length === 0 &&
      employeeEntries(view).length === count &&
      view.entries.at(-1)?.kind === 'model_answer',
    `${count} answered messages in ${threadId}`,
  );
}

/** The delayed-message routes as one employee sees them. */
function delayedOf(api: ChatApi) {
  return {
    create: (threadId: string, body: object) =>
      expectBody(
        api.raw('post', `/threads/${threadId}/delayed`, body),
        201,
        DelayedMessageSchema,
      ),
    sendNow: (threadId: string, delayedId: string) =>
      api.raw('post', `/threads/${threadId}/delayed/${delayedId}/send`),
    remove: (threadId: string, delayedId: string) =>
      api.raw('delete', `/threads/${threadId}/delayed/${delayedId}`),
  };
}

/** The delayed messages of the view as `[text, sendAt, refusal]`, in the view's order. */
function delayedLines(view: ConversationView): unknown[][] {
  return view.delayed.map((message: DelayedMessage) => [
    message.text,
    message.sendAt,
    message.refusal,
  ]);
}

/** The `change state` events of one conversation on the stream. */
function stateChanges(events: readonly SseEvent[], threadId: string): number {
  return events.filter((event) => {
    if (event.type !== 'change') return false;
    const parsed = LiveEventSchema.parse({
      type: event.type,
      data: event.data,
    });
    return (
      parsed.type === 'change' &&
      parsed.data.threadId === threadId &&
      parsed.data.kind === 'state'
    );
  }).length;
}

describe('composer-context / server - delayed messages (real AppModule + real Postgres, settable clock)', () => {
  let admin: Session;
  let roleId: string | undefined;
  const users: string[] = [];
  let restoreBuiltins: (() => Promise<void>) | undefined;
  let restoreModels: (() => Promise<void>) | undefined;
  let employee: () => Promise<Session>;
  let replies: ReturnType<typeof chatReplies>;
  const streams: SseStream[] = [];

  beforeAll(async () => {
    harness = await createTestApp(appOptions());
    harness.model.completeText({ text: 'Conversation title' });
    replies = chatReplies(harness.model);
    admin = await seedSuperAdmin(harness.app, `e2e-admin-${randomUUID()}`);
    users.push(admin.id);
    restoreModels = await useRunModels(currentApp, admin, {
      chat: { id: DEFAULT_MODEL, ...HAIKU_TEST_PRICES },
    });
    restoreBuiltins = await pointBuiltinsAt(currentApp, admin, DEFAULT_MODEL);
    const role = await allowRole(currentApp, admin, {
      name: 'composer-context-delayed',
      models: [DEFAULT_MODEL],
      servers: [],
    });
    roleId = role.id;
    employee = async () => {
      const session = await createEmployee(harness.app, admin);
      users.push(session.id);
      await role.add(session);
      return session;
    };
  }, TEST_TIMEOUT_MS);

  afterAll(async () => {
    if (harness === undefined) return;
    for (const opened of streams) opened.close();
    try {
      try {
        await restoreBuiltins?.();
        await restoreModels?.();
      } finally {
        await removeRunRows(harness.pool, {
          models: [DEFAULT_MODEL],
          roles: roleId === undefined ? [] : [roleId],
          users,
        });
      }
    } finally {
      await harness.close();
    }
  }, TEST_TIMEOUT_MS);

  /** A conversation started by its first message, answered. */
  async function started(api: ChatApi, text: string): Promise<string> {
    const { id } = await api.createThread();
    await api.send(id, text);
    await untilIdle(api, id, 1);
    return id;
  }

  // INT-4 -------------------------------------------------------------------------------------------------------------
  // AC: AC-03.1 "at the term the message enters the conversation and the agent starts a turn". AC-03.2 "a busy agent: the message
  //   waits in the queue as one sent by hand". AC-03.3 "not marked as a schedule's message". AC-03.4 "it carries its mentions and
  //   the plan mark; the snapshots are taken at the send". AC-03.6 send now or delete; a deleted one never leaves. AC-03.8 "a deleted
  //   conversation's messages do not leave; a fork keeps them in the source only". AC-03.10, DC-9 a term not after now: 400
  //   `SEND_AT_PASSED`, nothing written. AC-03.11 each at its term, one term by creation. DC-10 every change of a row tells the
  //   conversation's streams. AC-04.6 a sent delayed message is in the history. NFR-02 another employee's rows answer as missing.
  // Business constraints: rights and isolation between users; data integrity (Invariant 1: a deleted message never leaves).
  // Catches: (1) a due message not sent, sent out of term order, or sent with a schedule mark, without its plan mark or with the
  //   snapshot of the creation; (2) a message refused, lost or sent at once while the agent is busy instead of queued; (3) a deleted
  //   row sent anyway; (4) a past term accepted; (5) a row of a deleted conversation sent, or a refused row left without its reason;
  //   (6) a fork that copies the rows; (7) a create or delete that leaves other screens stale (no `change state`); (8) another
  //   employee who creates a row in, sends or deletes a row of someone else's conversation.
  it(
    'INT-4 AC-03.1 .. AC-03.4, AC-03.6, AC-03.8, AC-03.10, AC-03.11, DC-9, DC-10, NFR-02: delayed messages leave at their term in order with their mentions taken then, queue behind a busy agent, never leave once deleted or with their conversation; another employee reaches none',
    async () => {
      clock.set(at('2031-01-06T08:00:00Z'));
      const a = await employee();
      const b = await employee();
      const api = chatApi(harness.app, a);
      const delayed = delayedOf(api);
      replies.on('[cc4]', { text: 'CC4 ok.' });
      const thread = await started(api, '[cc4] first');
      const task = await expectBody(
        api.raw('post', '/tracker/tasks', {
          title: 'CC4 task',
          description: 'CC4 description one',
        }),
        201,
        TrackerTaskViewSchema,
      );
      const tab = await openStream(harness.app, a);
      streams.push(tab);
      await tab.next('ready');

      // A term not after now is refused and writes nothing
      const passed = await api.raw('post', `/threads/${thread}/delayed`, {
        text: '[cc4] too late',
        sendAt: '2031-01-06T08:00:00Z',
      });
      expect((await expectError(passed, 400)).errorCode).toBe('SEND_AT_PASSED');

      // Three rows: the later first; two of one term in their creation order. Each tells the stream.
      const later = await delayed.create(thread, {
        text: '[cc4] at half past nine',
        sendAt: '2031-01-06T09:30:00Z',
      });
      await delayed.create(thread, {
        text: '[cc4] at nine, first',
        sendAt: '2031-01-06T11:00:00+02:00',
        plan: true,
        mentions: [{ kind: 'task', id: task.id }],
      });
      await delayed.create(thread, {
        text: '[cc4] at nine, second',
        sendAt: '2031-01-06T09:00:00Z',
      });
      await tab.until(
        (events) => stateChanges(events, thread) >= 3,
        'three change state of the creates',
      );
      expect(delayedLines(await api.history(thread))).toEqual([
        ['[cc4] at nine, first', '2031-01-06T09:00:00.000Z', null],
        ['[cc4] at nine, second', '2031-01-06T09:00:00.000Z', null],
        ['[cc4] at half past nine', '2031-01-06T09:30:00.000Z', null],
      ]);

      // Another employee: creates nothing in the conversation, sends or deletes no row; the rows stay
      const apiB = chatApi(harness.app, b);
      expect(
        (
          await expectError(
            apiB.raw('post', `/threads/${thread}/delayed`, {
              text: '[cc4] foreign',
              sendAt: '2031-01-06T10:00:00Z',
            }),
            404,
          )
        ).errorCode,
      ).toBe('THREAD_NOT_FOUND');
      for (const answer of [
        await delayedOf(apiB).sendNow(thread, later.id),
        await delayedOf(apiB).remove(thread, later.id),
      ])
        expect((await expectError(answer, 404)).errorCode).toBe(
          'DELAYED_NOT_FOUND',
        );

      // A fork keeps no rows; a deleted row is gone and tells the stream
      const fork = await expectBody(
        api.raw('post', `/threads/${thread}/fork`),
        201,
        ThreadSummarySchema,
      );
      expect((await api.history(fork.id)).delayed).toEqual([]);
      expect((await delayed.remove(thread, later.id)).status).toBe(204);
      await tab.until(
        (events) => stateChanges(events, thread) >= 4,
        'change state of the delete',
      );
      expect(
        (await expectError(delayed.remove(thread, later.id), 404)).errorCode,
      ).toBe('DELAYED_NOT_FOUND');

      // The task changes before the term; at the term both leave in order, as the employee's messages, the snapshot of now
      await api.raw('patch', `/tracker/tasks/${task.id}`, {
        description: 'CC4 description two',
      });
      clock.set(at('2031-01-06T09:00:01Z'));
      await pass();
      const sent = await untilIdle(api, thread, 3);
      expect(texts(sent)).toEqual([
        '[cc4] first',
        '[cc4] at nine, first',
        '[cc4] at nine, second',
      ]);
      expect(employeeEntries(sent)[1]?.content).toMatchObject({
        schedule: null,
        plan: true,
        mentions: [
          {
            kind: 'task',
            id: task.id,
            text: expect.stringContaining('CC4 description two'),
          },
        ],
      });
      expect(sent.delayed).toEqual([]);
      clock.set(at('2031-01-06T09:30:01Z'));
      await pass();
      expect(texts(await api.history(thread))).toHaveLength(3);
      const history = await expectBody(
        api.raw('get', `/prompts?threadId=${thread}`),
        200,
        PromptHistoryResponseSchema,
      );
      expect(history.prompts.map(({ text }) => text)).toContain(
        '[cc4] at nine, second',
      );

      // A busy agent: the due message waits in the conversation's queue, then the agent answers it
      const hold = createLatch();
      replies.on('[cc4-busy]', { text: 'CC4 busy done.', latch: hold });
      await api.send(thread, '[cc4-busy] take a while');
      await hold.reached();
      await delayed.create(thread, {
        text: '[cc4] while busy',
        sendAt: '2031-01-06T10:00:00Z',
      });
      clock.set(at('2031-01-06T10:00:01Z'));
      await pass();
      const queued = await api.history(thread);
      expect(queued.delayed).toEqual([]);
      expect(
        queued.pending.map((message) =>
          message.source === 'user' ? message.text : message.source,
        ),
      ).toEqual(['[cc4] while busy']);
      hold.open();
      expect(texts(await untilIdle(api, thread, 5)).slice(3)).toEqual([
        '[cc4-busy] take a while',
        '[cc4] while busy',
      ]);

      // The conversation is deleted before the term: the message does not leave, its row keeps the reason
      const doomed = await started(api, '[cc4] doomed');
      const orphan = await delayed.create(doomed, {
        text: '[cc4] never',
        sendAt: '2031-01-06T11:00:00Z',
      });
      await api.deleteThread(doomed);
      clock.set(at('2031-01-06T11:00:01Z'));
      await pass();
      const { rows } = await harness.pool.query<{ refusal: string | null }>(
        'SELECT refusal FROM app.delayed_messages WHERE id = $1',
        [orphan.id],
      );
      expect(rows).toEqual([{ refusal: 'conversation_closed' }]);
      const { rows: messages } = await harness.pool.query(
        "SELECT seq FROM app.messages WHERE conversation_id = $1 AND content->>'text' = $2",
        [doomed, '[cc4] never'],
      );
      expect(messages).toEqual([]);
    },
    TEST_TIMEOUT_MS,
  );

  // INT-5 -------------------------------------------------------------------------------------------------------------
  // AC: AC-03.7 "the platform was down at the term: the message leaves once after the start; no restart sends one delayed message
  //   twice". AC-03.6 «send now». Invariant 1 "a row leaves only in the commit that puts the message in the conversation, so a
  //   message leaves at most once"; Invariant 2.
  // Business constraints: restarts and concurrency (one message never sent twice).
  // Catches: (1) the pass and «send now» both sending one row; (2) a «send now» that sends but keeps the row, so the term sends it
  //   again; (3) a term passed while the server was down never sent, or sent twice by the startup pass and the next one.
  it(
    'INT-5 AC-03.6, AC-03.7, Invariants 1, 2: the pass and «send now» at once send one message; after a restart past the term the message leaves once',
    async () => {
      clock.set(at('2031-01-07T08:00:00Z'));
      const a = await employee();
      // The restart below replaces the app: the requests go to whichever is up.
      const api = chatApi(currentApp, a);
      const delayed = delayedOf(api);
      replies.on('[cc5]', { text: 'CC5 ok.' });
      const thread = await started(api, '[cc5] first');

      // The pass and «send now» race for one due row
      const raced = await delayed.create(thread, {
        text: '[cc5] raced',
        sendAt: '2031-01-07T09:00:00Z',
      });
      clock.set(at('2031-01-07T09:00:01Z'));
      const [, now] = await Promise.all([
        pass(),
        delayed.sendNow(thread, raced.id),
      ]);
      if (now.status === 200)
        expect(SendDelayedResponseSchema.parse(now.body)).toEqual({
          refusal: null,
        });
      else
        expect((await expectError(now, 404)).errorCode).toBe(
          'DELAYED_NOT_FOUND',
        );
      await untilIdle(api, thread, 2);
      await pass();
      expect(texts(await api.history(thread))).toEqual([
        '[cc5] first',
        '[cc5] raced',
      ]);

      // The server is down at the term; the restarted one sends the message once
      await delayed.create(thread, {
        text: '[cc5] after the restart',
        sendAt: '2031-01-07T10:00:00Z',
      });
      await harness.close();
      clock.set(at('2031-01-07T10:30:00Z'));
      harness = await createTestApp(appOptions());
      await pass();
      const restarted = await untilIdle(api, thread, 3);
      await pass();
      expect(texts(restarted)).toEqual([
        '[cc5] first',
        '[cc5] raced',
        '[cc5] after the restart',
      ]);
      expect(texts(await api.history(thread))).toHaveLength(3);
      expect(restarted.delayed).toEqual([]);
    },
    TEST_TIMEOUT_MS,
  );
});
