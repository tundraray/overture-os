import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createLatch } from '@overture-os/agents/testing';
import {
  DelayedMessageSchema,
  LiveEventSchema,
  PromptHistoryResponseSchema,
  SendDelayedResponseSchema,
  ThreadSummarySchema,
  TrackerTaskViewSchema,
  type ConversationView,
  type DelayedMessage,
  type HistoryEntry,
} from '@overture-os/contracts';
import { waitFor } from '@overture-os/db/testing';
import { systemClock, type Clock } from '@overture-os/runtime';

import { DelayedMessagesService } from '../src/chat/delayed/delayed-messages.service';

import {
  allowRole,
  HAIKU_TEST_PRICES,
  removeRunRows,
  runModel,
  useRunModels,
} from './support/access';
import { chatApi, expectBody, expectError, type ChatApi } from './support/api';
import { chatReplies } from './support/chat-replies';
import {
  appOfBoot,
  createTestApp,
  type TestApp,
  type TestAppOptions,
} from './support/createTestApp';
import { pointBuiltinsAt } from './support/library';
import { createUser, seedSuperAdmin, type Session } from './support/session';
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

const currentApp = appOfBoot(() => harness);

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

type UserEntry = Extract<HistoryEntry, { kind: 'task' | 'user_message' }>;

function userEntries(view: ConversationView): UserEntry[] {
  return view.entries.filter(
    (entry): entry is UserEntry =>
      entry.kind === 'task' || entry.kind === 'user_message',
  );
}

function texts(view: ConversationView): string[] {
  return userEntries(view).map((entry) => entry.content.text);
}

/** Waits until the conversation is free with `count` messages of the user, the last answered. */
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
      userEntries(view).length === count &&
      view.entries.at(-1)?.kind === 'model_answer',
    `${count} answered messages in ${threadId}`,
  );
}

/** The delayed-message routes as one user sees them. */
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
  let user: () => Promise<Session>;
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

    user = async () => {
      const session = await createUser(harness.app, admin);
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

  it(
    'delayed messages leave at their term in order with their mentions taken then, queue behind a busy agent, never leave once deleted or with their conversation; another user reaches none',
    async () => {
      clock.set(at('2031-01-06T08:00:00Z'));
      const a = await user();
      const b = await user();
      const api = chatApi(harness.app, a);
      const delayed = delayedOf(api);
      replies.on('[cc4]', { text: 'CC4 ok.' });
      const thread = await started(api, '[cc4] first');

      const task = await expectBody(
        api.raw('post', '/tracker/tasks', {
          instruction: 'CC4 instruction one',
          agentId: null,
          when: {
            rule: { kind: 'daily', time: '09:00' },
            timeZone: 'UTC',
            endDate: null,
          },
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
        tools: [{ kind: 'plan' }],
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

      // Another user: creates nothing in the conversation, sends or deletes no row; the rows stay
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
      ]) {
        expect((await expectError(answer, 404)).errorCode).toBe(
          'THREAD_NOT_FOUND',
        );
      }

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

      // The task changes before the term; at the term both leave in order, as the user's messages, the snapshot of now
      await api.raw('patch', `/tracker/tasks/${task.id}`, {
        instruction: 'CC4 instruction two',
      });

      clock.set(at('2031-01-06T09:00:01Z'));
      await pass();
      const sent = await untilIdle(api, thread, 3);

      expect(texts(sent)).toEqual([
        '[cc4] first',
        '[cc4] at nine, first',
        '[cc4] at nine, second',
      ]);

      expect(userEntries(sent)[1]?.content).toMatchObject({
        tools: [{ kind: 'plan' }],
        mentions: [
          {
            kind: 'task',
            id: task.id,
            text: expect.stringContaining('CC4 instruction two'),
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

  it(
    '7, Invariants 1, 2: the pass and «send now» at once send one message; after a restart past the term the message leaves once',
    async () => {
      clock.set(at('2031-01-07T08:00:00Z'));
      const a = await user();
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

      if (now.status === 200) {
        expect(SendDelayedResponseSchema.parse(now.body)).toEqual({
          refusal: null,
        });
      } else {
        expect((await expectError(now, 404)).errorCode).toBe(
          'DELAYED_NOT_FOUND',
        );
      }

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
