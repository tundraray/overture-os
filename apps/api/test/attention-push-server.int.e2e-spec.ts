// attention-push / server - API integration (real AppModule + real Postgres, no runtime workers, PushSender replaced)
// Design Doc: docs/features/attention-push/design-server.md, KD-1 .. KD-7, Flows 1, 3, 4, Contract Definitions, Security Considerations.
// PRD: docs/features/attention-push/prd.md AC-01.1 .. AC-01.6, AC-02.1 .. AC-02.3, AC-04.x, AC-06.1 .. AC-06.4; DC-1 .. DC-10, NFR-02 of the design.
// Test type: Integration, run by `pnpm --filter api test:e2e` (never in the default `vitest run`).
// Run only against a test database (DATABASE_URL): this config migrates it on load.
//
// Harness: one `createTestApp({ captureLog: true, pushSender })`. `PushSender` is the one caller of `web-push`; the double below replaces only
// the network: it records each push and answers as the test tells it, through the real `settledOutcome` (a 410 is a real `WebPushError`, the
// timeout is the library's `Socket timeout` error), so no request leaves the process. An attention event is the writer's real signal,
// `pg_notify('conversation_change', ...)`, which the live hub of this app receives; conversations are real roots (a first message, no workers).
// Unique employees, devices and conversations per test; no sleeps. A "no push" claim waits for the service's `push attention not sent` record
// of that conversation, or for the stream event the hub sent instead.
//
// Budget (part server): Integration 5, E2E 0.
//
// Proven elsewhere and not repeated here:
// - unit `push-sender.spec.ts`: which answer of the push service is `gone` and which `unreachable` (every status code and error as rows);
//   `packages/contracts` `push.spec.ts`: the endpoint host list, `https:` only, no port, the field lengths (one wiring row is in INT-3);
//   `levels.spec.ts` (`levelAllows`): every level with every event (one row per level source is wired in INT-3).
// - `live-feed-server.int.e2e-spec.ts` INT-1: a subagent's answer and a partial answer give no attention signal (AC-01.3), so no push either.
// - not automated: delivery to a real device and the 5-second bound against a real push service (NFR-01) - the part `web` and the owner check
//   them in a browser; the payload's encryption (NFR-03) is the library's.

import { randomUUID } from 'node:crypto';
import {
  type AttentionEvent,
  type Language,
  type PushPayload,
  PushKeySchema,
  PushTestResponseSchema,
} from '@overture-os/contracts';
import { waitFor } from '@overture-os/db/testing';
import { WebPushError } from 'web-push';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { removeRunRows } from './support/access';
import { type ChatApi, expectBody, expectError } from './support/api';
import { createTestApp, type TestApp } from './support/createTestApp';
import {
  conversationsSetup,
  type ConversationsSetup,
  startConversation,
} from './support/library';
import {
  ageSession,
  apiRequest,
  seedSuperAdmin,
  type Session,
} from './support/session';
import { openStream } from './support/sseClient';
import { PushSender, settledOutcome } from '../src/push/push-sender';

/** Bound of one test; the rows settle far sooner. */
const TEST_TIMEOUT_MS = 120_000;

/** How the push service answers one device. */
type ServiceAnswer = 'accept' | 'gone' | 'timeout' | 'hang';

/**
 * `PushSender` without the network: records every push and answers per endpoint (`accept` by default). The answer goes through the real
 * `settledOutcome`, as the library's would; `hang` never answers until `releaseHeld`.
 */
class RecordingPushSender extends PushSender {
  readonly sends: { endpoint: string; payload: PushPayload }[] = [];
  private readonly answers = new Map<string, ServiceAnswer>();
  private readonly held: (() => void)[] = [];

  answer(endpoint: string, answer: ServiceAnswer): void {
    this.answers.set(endpoint, answer);
  }

  /** The pushes to this endpoint, in order. */
  to(endpoint: string): PushPayload[] {
    return this.sends
      .filter((sent) => sent.endpoint === endpoint)
      .map((sent) => sent.payload);
  }

  releaseHeld(): void {
    for (const release of this.held.splice(0)) release();
  }

  override async send({
    subscription,
    payload,
  }: Parameters<PushSender['send']>[0]): ReturnType<PushSender['send']> {
    this.sends.push({ endpoint: subscription.endpoint, payload });
    const answer = this.answers.get(subscription.endpoint) ?? 'accept';
    const [settled] = await Promise.allSettled([
      this.serviceAnswer(answer, subscription.endpoint),
    ]);
    return settledOutcome(settled);
  }

  private serviceAnswer(
    answer: ServiceAnswer,
    endpoint: string,
  ): Promise<{ statusCode: number }> {
    switch (answer) {
      case 'accept':
        return Promise.resolve({ statusCode: 201 });
      case 'gone':
        return Promise.reject(
          new WebPushError(
            'Received unexpected response code',
            410,
            {},
            '',
            endpoint,
          ),
        );
      case 'timeout':
        return Promise.reject(new Error('Socket timeout'));
      case 'hang':
        return new Promise((resolve) =>
          this.held.push(() => resolve({ statusCode: 201 })),
        );
    }
  }
}

let harness: TestApp;
let admin: Session;
let setup: ConversationsSetup | undefined;
const sender = new RecordingPushSender();
const employees: string[] = [];

/** A browser's subscription body: a unique FCM endpoint and keys of the browser's shape (the double never encrypts). */
function device(language: Language) {
  const token = randomUUID();
  return {
    endpoint: `https://fcm.googleapis.com/fcm/send/ap-${token}`,
    keys: { p256dh: `p256dh-${token}`, auth: `auth-${token}` },
    language,
  };
}

/** `PUT /api/push/subscription` as the employee: 204. */
async function subscribe(
  api: ChatApi,
  body: ReturnType<typeof device>,
): Promise<void> {
  const answered = await api.raw('put', '/push/subscription', body);
  expect(answered.status, JSON.stringify(answered.body)).toBe(204);
}

/** A new employee who may start conversations; removed with the file. */
async function newEmployee(): Promise<ChatApi> {
  if (setup === undefined) throw new Error('No conversations setup');
  const api = await setup.newEmployee();
  employees.push(api.session.id);
  return api;
}

/** The writer's attention signal of the conversation, as `pg_notify` of the agents package sends it. */
async function announce(
  ownerId: string,
  threadId: string,
  event: AttentionEvent,
): Promise<void> {
  await harness.pool.query(`SELECT pg_notify('conversation_change', $1)`, [
    JSON.stringify({
      ownerId,
      event: { type: 'attention', data: { threadId, event } },
    }),
  ]);
}

/** The pushes of one conversation, by endpoint. */
function pushesOf(
  threadId: string,
): { endpoint: string; payload: PushPayload }[] {
  return sender.sends
    .filter(
      ({ payload }) =>
        payload.kind === 'attention' && payload.threadId === threadId,
    )
    .sort((a, b) => a.endpoint.localeCompare(b.endpoint));
}

/** The logger records of the app with this message, parsed from the captured console lines. */
function logged(message: string): Record<string, unknown>[] {
  return harness.log.flatMap((line) => {
    try {
      const record = JSON.parse(line) as {
        message?: unknown;
        fields?: Record<string, unknown>;
      };
      return record.message === message ? [record.fields ?? {}] : [];
    } catch {
      return [];
    }
  });
}

/** The endpoints of the employee's subscription rows, sorted. */
async function endpointsOf(userId: string): Promise<string[]> {
  const { rows } = await harness.pool.query<{ endpoint: string }>(
    'SELECT endpoint FROM app.push_subscriptions WHERE user_id = $1 ORDER BY endpoint',
    [userId],
  );
  return rows.map((row) => row.endpoint);
}

beforeAll(async () => {
  harness = await createTestApp({ captureLog: true, pushSender: sender });
  // A first message starts a title in the background; an empty answer leaves the conversation untitled.
  harness.model.completeText({ text: '' });
  admin = await seedSuperAdmin(harness.app, `e2e-admin-${randomUUID()}`);
  setup = await conversationsSetup(harness.app, admin);
}, TEST_TIMEOUT_MS);

afterAll(async () => {
  if (harness === undefined) return;
  sender.releaseHeld();
  try {
    try {
      await setup?.restore();
    } finally {
      if (admin !== undefined)
        await removeRunRows(harness.pool, {
          models: setup === undefined ? [] : [setup.model],
          roles: setup === undefined ? [] : [setup.roleId],
          users: [admin.id, ...employees],
        });
    }
  } finally {
    await harness.close();
  }
}, TEST_TIMEOUT_MS);

describe('attention-push server', () => {
  // INT-1 -------------------------------------------------------------------------------------------------------------
  // AC: AC-01.6, DC-4, NFR-02. The pair is created by the first caller over the empty built-in value; a concurrent first caller reads the
  //   winner's pair; the private key reaches no response and no log line.
  // Catches: two first calls answering different public keys (the browser then subscribes under a key the server does not sign with);
  //   the private key in the key response or in the log (it goes to Sentry).
  it(
    'INT-1 DC-4, NFR-02: two concurrent first key reads give one public key, the one stored; the private key is in no response and no log',
    async () => {
      const api = await newEmployee();
      await harness.pool.query(
        `UPDATE app.settings SET value = '{"publicKey": "", "privateKey": ""}'::jsonb WHERE key = 'web_push_keys'`,
      );

      const answers = await Promise.all([
        api.raw('get', '/push/key'),
        api.raw('get', '/push/key'),
      ]);
      const [first, second] = answers.map((answer) => {
        expect(answer.status).toBe(200);
        return PushKeySchema.parse(answer.body).publicKey;
      });
      const third = await api.raw('get', '/push/key');

      const { rows } = await harness.pool.query<{
        value: { publicKey: string; privateKey: string };
      }>(`SELECT value FROM app.settings WHERE key = 'web_push_keys'`);
      const stored = rows[0]?.value;
      expect(stored?.privateKey).not.toBe('');
      expect(first).not.toBe('');
      expect(second).toBe(first);
      expect(PushKeySchema.parse(third.body).publicKey).toBe(first);
      expect(stored?.publicKey).toBe(first);

      const privateKey = stored?.privateKey ?? '';
      for (const answer of [...answers, third])
        expect(answer.text).not.toContain(privateKey);
      expect(harness.log.filter((line) => line.includes(privateKey))).toEqual(
        [],
      );
    },
    TEST_TIMEOUT_MS,
  );

  // INT-2 -------------------------------------------------------------------------------------------------------------
  // AC: AC-04.1, AC-04.3, AC-04.4, DC-3, Flow 3; Security Considerations (the endpoint and the browser's keys are never logged).
  // Catches: (1) a test push to another employee's endpoint (one can ping a colleague's device, or learn it is subscribed); (2) a 410 that
  //   keeps the row, so every later event goes to a dead device; (3) a timeout that deletes a live subscription; (4) the test texts not in
  //   the subscription's language; (5) the endpoint or a browser key written to the log.
  describe('INT-2 POST /api/push/test: the outcome and the row per answer of the push service', () => {
    it.each([
      {
        name: 'own device, accepted',
        answer: 'accept' as const,
        foreign: false,
        outcome: 'sent',
        rowKept: true,
        pushed: [
          {
            kind: 'test',
            title: 'Overture OS',
            body: 'Тестовое уведомление: на этом устройстве всё работает.',
          },
        ],
      },
      {
        name: 'own device, 410 from the push service',
        answer: 'gone' as const,
        foreign: false,
        outcome: 'gone',
        rowKept: false,
        pushed: [
          {
            kind: 'test',
            title: 'Overture OS',
            body: 'Тестовое уведомление: на этом устройстве всё работает.',
          },
        ],
      },
      {
        name: 'own device, no answer in time',
        answer: 'timeout' as const,
        foreign: false,
        outcome: 'unreachable',
        rowKept: true,
        pushed: [
          {
            kind: 'test',
            title: 'Overture OS',
            body: 'Тестовое уведомление: на этом устройстве всё работает.',
          },
        ],
      },
      {
        name: "another employee's device",
        answer: 'accept' as const,
        foreign: true,
        outcome: 'gone',
        rowKept: true,
        pushed: [],
      },
    ])(
      '$name -> $outcome',
      async ({ answer, foreign, outcome, rowKept, pushed }) => {
        const owner = await newEmployee();
        const caller = foreign ? await newEmployee() : owner;
        const subscription = device('ru');
        await subscribe(owner, subscription);
        sender.answer(subscription.endpoint, answer);

        const answered = await expectBody(
          caller.raw('post', '/push/test', {
            endpoint: subscription.endpoint,
          }),
          200,
          PushTestResponseSchema,
        );

        expect(answered.outcome).toBe(outcome);
        expect(sender.to(subscription.endpoint)).toEqual(pushed);
        expect(await endpointsOf(owner.session.id)).toEqual(
          rowKept ? [subscription.endpoint] : [],
        );
        const token = subscription.endpoint.slice(
          subscription.endpoint.lastIndexOf('/') + 1,
        );
        expect(
          harness.log.filter((line) => line.includes(token.slice(3))),
        ).toEqual([]);
      },
      TEST_TIMEOUT_MS,
    );
  });

  // INT-3 -------------------------------------------------------------------------------------------------------------
  // AC: AC-01.1, AC-01.2, AC-06.2, DC-1, DC-2, DC-8, Flow 1 (the order of C3), KD-6; the endpoint check of Input Validation (one wiring row).
  // Catches: (1) a push to a device whose endpoint moved to another employee - one browser showing two employees' conversations; (2) the
  //   texts in one language for every device instead of each subscription's; (3) an untitled conversation pushed with an empty title;
  //   (4) a push past the conversation's or the employee's level; (5) a push about a deleted conversation; (6) an endpoint off the push
  //   services' list written (the server would send to an address of the organisation's network).
  it(
    "INT-3 DC-1, DC-2, DC-8: an attention event goes to the owner's devices only, in each one's language, by both levels, never of a deleted conversation",
    async () => {
      const anna = await newEmployee();
      const boris = await newEmployee();
      const annaId = anna.session.id;
      const borisId = boris.session.id;
      const annaEn = device('en');
      const annaRu = device('ru');
      const moved = device('en');
      await subscribe(anna, annaEn);
      await subscribe(anna, annaRu);
      await subscribe(anna, moved);
      const offList = await expectError(
        anna.raw('put', '/push/subscription', {
          ...device('en'),
          endpoint: 'https://evil.example/x',
        }),
        400,
      );
      expect(offList.errorCode).toBe('VALIDATION_FAILED');
      // The same browser, now signed in as Boris, writes its subscription in his language
      await subscribe(boris, { ...moved, language: 'ru' });
      expect(await endpointsOf(annaId)).toEqual(
        [annaEn.endpoint, annaRu.endpoint].sort(),
      );

      const rows: {
        name: string;
        api: ChatApi;
        ownerId: string;
        title: string | null;
        before?: (threadId: string) => Promise<void>;
        event: AttentionEvent;
        pushed: { endpoint: string; title: string; body: string }[];
        skipped?: string;
      }[] = [
        {
          name: 'titled, a decision: both of her devices, each in its language, none to the moved one',
          api: anna,
          ownerId: annaId,
          title: 'Quarterly report',
          event: 'decision',
          pushed: [
            {
              endpoint: annaEn.endpoint,
              title: 'Quarterly report',
              body: 'Waiting for your decision',
            },
            {
              endpoint: annaRu.endpoint,
              title: 'Quarterly report',
              body: 'Ждёт вашего решения',
            },
          ],
        },
        {
          name: 'untitled, a failure',
          api: anna,
          ownerId: annaId,
          title: null,
          event: 'failure',
          pushed: [
            {
              endpoint: annaEn.endpoint,
              title: 'New chat',
              body: 'Failed: the agent stopped with an error',
            },
            {
              endpoint: annaRu.endpoint,
              title: 'Новая беседа',
              body: 'Сбой: агент остановился с ошибкой',
            },
          ],
        },
        {
          name: "the moved endpoint carries Boris's answer in his language",
          api: boris,
          ownerId: borisId,
          title: null,
          event: 'answer',
          pushed: [
            {
              endpoint: moved.endpoint,
              title: 'Новая беседа',
              body: 'Ответ готов',
            },
          ],
        },
        {
          name: "the conversation's level is off",
          api: anna,
          ownerId: annaId,
          title: null,
          before: async (threadId) => {
            const answered = await anna.raw(
              'put',
              `/threads/${threadId}/notification-level`,
              { level: 'off' },
            );
            expect(answered.status).toBe(204);
          },
          event: 'decision',
          pushed: [],
          skipped: 'level',
        },
        {
          name: "the employee's level is decisions and failures, an answer",
          api: boris,
          ownerId: borisId,
          title: null,
          before: async () => {
            const answered = await boris.raw(
              'put',
              '/auth/me/notification-level',
              { level: 'decisions_and_failures' },
            );
            expect(answered.status).toBe(204);
          },
          event: 'answer',
          pushed: [],
          skipped: 'level',
        },
        {
          name: 'the conversation is deleted',
          api: anna,
          ownerId: annaId,
          title: 'Quarterly report',
          before: (threadId) => anna.deleteThread(threadId),
          event: 'decision',
          pushed: [],
          skipped: 'no_conversation',
        },
      ];

      for (const row of rows) {
        const { id: threadId } = await startConversation(row.api);
        if (row.title !== null) await row.api.renameThread(threadId, row.title);
        await row.before?.(threadId);

        await announce(row.ownerId, threadId, row.event);

        if (row.skipped === undefined) {
          await waitFor(
            () => pushesOf(threadId),
            (pushes) => pushes.length > 0,
            `the pushes of "${row.name}"`,
          );
        } else {
          const records = await waitFor(
            () =>
              logged('push attention not sent').filter(
                (fields) => fields.threadId === threadId,
              ),
            (found) => found.length > 0,
            `the skip of "${row.name}"`,
          );
          expect(
            records.map((fields) => fields.reason),
            row.name,
          ).toEqual([row.skipped]);
        }
        expect(pushesOf(threadId), row.name).toEqual(
          row.pushed
            .map(({ endpoint, title, body }) => ({
              endpoint,
              payload: { kind: 'attention', threadId, title, body },
            }))
            .sort((a, b) => a.endpoint.localeCompare(b.endpoint)),
        );
      }
    },
    TEST_TIMEOUT_MS,
  );

  // INT-4 -------------------------------------------------------------------------------------------------------------
  // AC: AC-02.1, AC-02.2, AC-02.3, DC-5, DC-6, KD-1.
  // Catches: (1) a push while a tab of the employee is open (the event shows twice: in the tab and on the phone); (2) no push after the last
  //   tab closed; (3) a push service that does not answer holding the hub's signals, so other employees' tabs stop getting events.
  it(
    'INT-4 DC-5, DC-6: an open stream takes the event instead of push, the next event after it closes goes push; a silent push service holds no stream',
    async () => {
      const anna = await newEmployee();
      const annaId = anna.session.id;
      const annaDevice = device('en');
      await subscribe(anna, annaDevice);
      const { id: threadId } = await startConversation(anna);

      const stream = await openStream(harness.app, anna.session);
      try {
        await stream.next('ready');
        await announce(annaId, threadId, 'decision');
        const event = await stream.next('attention', 10_000);
        expect(event.data).toEqual({ threadId, event: 'decision' });
        expect(pushesOf(threadId)).toEqual([]);
      } finally {
        stream.close();
      }

      // The hub drops the stream once the server sees the connection closed: the next event after that goes push
      await waitFor(
        async () => {
          await announce(annaId, threadId, 'failure');
          return pushesOf(threadId);
        },
        (pushes) => pushes.length > 0,
        'a push after the stream closed',
      );
      expect(pushesOf(threadId)[0]?.payload).toMatchObject({
        body: 'Failed: the agent stopped with an error',
      });

      // Boris's device never answers; Anna's tab still gets her event at once
      const boris = await newEmployee();
      const borisId = boris.session.id;
      const silent = device('en');
      await subscribe(boris, silent);
      sender.answer(silent.endpoint, 'hang');
      const { id: borisThread } = await startConversation(boris);
      await announce(borisId, borisThread, 'decision');
      await waitFor(
        () => sender.to(silent.endpoint),
        (pushes) => pushes.length === 1,
        "the push to Boris's silent device",
      );
      const annaThread = (await startConversation(anna)).id;
      const reopened = await openStream(harness.app, anna.session);
      try {
        await reopened.next('ready');
        await announce(annaId, annaThread, 'answer');
        const event = await reopened.next('attention', 10_000);
        expect(event.data).toEqual({ threadId: annaThread, event: 'answer' });
      } finally {
        reopened.close();
        sender.releaseHeld();
      }
    },
    TEST_TIMEOUT_MS,
  );

  // INT-5 -------------------------------------------------------------------------------------------------------------
  // AC: AC-06.1, AC-06.3, AC-06.4, DC-7, DC-9, DC-10, KD-3, Flow 4.
  // Catches: (1) sign-out on a device without a live session keeping its subscription (the next employee's browser gets the former one's
  //   events) or deleting the employee's other devices; (2) a sign-out without the field deleting rows; (3) a disabled employee's devices
  //   still subscribed, or brought back by enabling; (4) an expired sign-in or a password reset dropping the devices (night events lost).
  describe('INT-5 the subscription rows over sign-out, disabling and the end of a sign-in', () => {
    it.each([
      {
        name: 'sign-out on the device without a cookie, with its endpoint',
        act: async (_employee: Session, first: string) => {
          const answered = await apiRequest(
            harness.app,
            null,
            'post',
            '/auth/sign-out',
            { pushEndpoint: first },
          );
          expect(answered.status).toBe(204);
        },
        kept: ['second'],
      },
      {
        name: 'sign-out without a body',
        act: async (employee: Session) => {
          const answered = await apiRequest(
            harness.app,
            employee,
            'post',
            '/auth/sign-out',
          );
          expect(answered.status).toBe(204);
        },
        kept: ['first', 'second'],
      },
      {
        name: 'disabled, then enabled',
        act: async (employee: Session) => {
          for (const step of ['block', 'unblock'])
            expect(
              (
                await apiRequest(
                  harness.app,
                  admin,
                  'post',
                  `/admin/users/${employee.id}/${step}`,
                )
              ).status,
            ).toBe(200);
        },
        kept: [],
      },
      {
        name: 'password reset by the administrator',
        act: async (employee: Session) => {
          const answered = await apiRequest(
            harness.app,
            admin,
            'put',
            `/admin/users/${employee.id}/password`,
            { password: 'e2e-password-reset-12' },
          );
          expect(answered.status).toBe(204);
        },
        kept: ['first', 'second'],
      },
      {
        name: 'the sign-in expired',
        act: async (employee: Session) => {
          await ageSession(harness.pool, employee.cookie, {
            createdMinutesAgo: 1441,
            lastSeenMinutesAgo: 1,
          });
          const answered = await apiRequest(
            harness.app,
            employee,
            'get',
            '/auth/me',
          );
          expect(answered.status).toBe(401);
        },
        kept: ['first', 'second'],
      },
    ])(
      '$name',
      async ({ act, kept }) => {
        const api = await newEmployee();
        const employee = api.session;
        const devices = { first: device('en'), second: device('ru') };
        await subscribe(api, devices.first);
        await subscribe(api, devices.second);

        await act(employee, devices.first.endpoint);

        expect(await endpointsOf(employee.id)).toEqual(
          kept
            .map((name) => devices[name as keyof typeof devices].endpoint)
            .sort(),
        );
      },
      TEST_TIMEOUT_MS,
    );
  });
});
