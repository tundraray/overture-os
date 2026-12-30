import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  LiveEventSchema,
  ThreadSummarySchema,
  TRACKER_REPORT_TOOL,
  TrackerDelegationResponseSchema,
  TrackerTaskListResponseSchema,
  TrackerTaskViewSchema,
  type ConversationView,
  type TrackerFeedItem,
  type TrackerTaskView,
} from '@overture-os/contracts';
import { waitFor } from '@overture-os/db/testing';

import {
  allowRole,
  HAIKU_TEST_PRICES,
  removeRunRows,
  runModel,
  useRunModels,
} from './support/access';
import {
  chatApi,
  expectBody,
  expectError,
  type ChatApi,
  type Method,
} from './support/api';
import { createTestApp, type TestApp } from './support/createTestApp';
import { pointBuiltinsAt } from './support/library';
import { createUser, seedSuperAdmin, type Session } from './support/session';
import { openStream, type SseEvent, type SseStream } from './support/sseClient';

/** Bound of one test; the rows and events settle far sooner. */
const TEST_TIMEOUT_MS = 120_000;
/** The model of the file's built-in records: the chat runs on it. */
const DEFAULT_MODEL = runModel('claude-haiku-5-5');
/** What the model reads when the task of its conversation is deleted, and when the user closed it. */
const DELETED_TEXT =
  'The user deleted the task of this conversation, so nothing was written.';
const CLOSED_TEXT =
  'The user has closed the task, so its status was not changed. The comment was written.';

/** The start message of a delegation to the chat agent in English (design, start message), as a literal. */
function startMessage(task: {
  title: string;
  description: string;
  comments: readonly string[];
}): string {
  return [
    'Task from the tracker',
    `Title: ${task.title}`,
    'Description:',
    task.description,
    'Status: in_progress',
    ...(task.comments.length === 0
      ? []
      : [
          '',
          'Last comments:',
          ...task.comments.map((comment) => `- you: ${comment}`),
        ]),
    '',
    'Work on this task yourself.',
    'Report on the task with tracker_report: a comment on how the work goes;',
    'status in_review when the work is done, needs_decision when the user must decide something.',
    'The task changes only through these calls.',
  ].join('\n');
}

/** The tracker routes as one user sees them. */
function trackerOf(api: ChatApi) {
  return {
    create: (title: string, description: string) =>
      expectBody(
        api.raw('post', '/tracker/tasks', { title, description }),
        201,
        TrackerTaskViewSchema,
      ),
    list: async (status?: string) =>
      (
        await expectBody(
          api.raw(
            'get',
            `/tracker/tasks${status === undefined ? '' : `?status=${status}`}`,
          ),
          200,
          TrackerTaskListResponseSchema,
        )
      ).tasks,
    get: (id: string) =>
      expectBody(
        api.raw('get', `/tracker/tasks/${id}`),
        200,
        TrackerTaskViewSchema,
      ),
    patch: (id: string, patch: object) =>
      expectBody(
        api.raw('patch', `/tracker/tasks/${id}`, patch),
        200,
        TrackerTaskViewSchema,
      ),
    comment: (id: string, text: string) =>
      expectBody(
        api.raw('post', `/tracker/tasks/${id}/comments`, {
          text,
          forward: false,
        }),
        201,
        TrackerTaskViewSchema,
      ),
    /** Delegates to the chat agent, in English. */
    delegate: (id: string, note?: string) =>
      expectBody(
        api.raw('post', `/tracker/tasks/${id}/delegations`, {
          agentId: null,
          language: 'en',
          ...(note === undefined ? {} : { note }),
        }),
        201,
        TrackerDelegationResponseSchema,
      ),
  };
}

/** The feed without its times: `[kind, author, what, conversation]` per entry, oldest first. */
function feedOf(view: TrackerTaskView): unknown[][] {
  return view.feed.map((item: TrackerFeedItem) => {
    if (item.kind === 'created') return ['created'];
    if (item.kind === 'delegated') return ['delegated', item.conversationId];
    return [
      item.kind,
      item.author,
      item.kind === 'comment' ? item.text : item.status,
      item.conversationId,
    ];
  });
}

/** The results of `tracker_report` in a conversation as `[outcome, refusalReason, text]`, in order. */
function reportsOf(view: ConversationView): unknown[][] {
  return view.entries.flatMap((entry) =>
    entry.kind === 'tool_result' && entry.content.tool === TRACKER_REPORT_TOOL
      ? [
          [
            entry.content.outcome,
            entry.content.refusalReason,
            entry.content.text,
          ],
        ]
      : [],
  );
}

/** The user's messages of a conversation, in order: its first message is the root's `task`. */
function userTexts(view: ConversationView): string[] {
  return view.entries.flatMap((entry) =>
    entry.kind === 'task' || entry.kind === 'user_message'
      ? [entry.content.text]
      : [],
  );
}

/** The `change` and `attention` events of one conversation as literal lines, in arrival order, checked against the contract. */
function liveLines(events: readonly SseEvent[], threadId: string): string[] {
  return events.flatMap((event) => {
    if (event.type !== 'change' && event.type !== 'attention') return [];
    const parsed = LiveEventSchema.parse({
      type: event.type,
      data: event.data,
    });
    if (parsed.type === 'change' && parsed.data.threadId === threadId)
      return [`change ${parsed.data.kind}`];
    if (parsed.type === 'attention' && parsed.data.threadId === threadId)
      return [`attention ${parsed.data.event}`];
    return [];
  });
}

/** Waits until the stream carried `line` of the conversation `count` times. */
function untilLine(
  stream: SseStream,
  threadId: string,
  line: string,
  count = 1,
): Promise<void> {
  return stream.until(
    (events) =>
      liveLines(events, threadId).filter((got) => got === line).length >= count,
    `${count} × "${line}" of ${threadId}`,
  );
}

interface RouteCall {
  readonly method: Method;
  readonly path: (id: string) => string;
  readonly body?: object;
}

/** Every route with a task id (Contract Definitions), each with a body its schema takes. */
const TASK_ROUTES: readonly RouteCall[] = [
  { method: 'get', path: (id) => `/tracker/tasks/${id}` },
  {
    method: 'patch',
    path: (id) => `/tracker/tasks/${id}`,
    body: { title: 'TT1 hijacked' },
  },
  {
    method: 'patch',
    path: (id) => `/tracker/tasks/${id}`,
    body: { status: 'cancelled' },
  },
  {
    method: 'post',
    path: (id) => `/tracker/tasks/${id}/comments`,
    body: { text: 'TT1 foreign comment', forward: false },
  },
  {
    method: 'post',
    path: (id) => `/tracker/tasks/${id}/comments`,
    body: { text: 'TT1 foreign message', forward: true },
  },
  {
    method: 'post',
    path: (id) => `/tracker/tasks/${id}/delegations`,
    body: { agentId: null, language: 'en', note: 'TT1 foreign note' },
  },
  { method: 'delete', path: (id) => `/tracker/tasks/${id}` },
];

describe('task-tracker / server - integration (real AppModule + real Postgres, scripted model)', () => {
  let harness: TestApp;
  let admin: Session;
  let roleId: string | undefined;
  /** Every user the file made: deleted in `afterAll`, their conversations and tasks by cascade. */
  const users: string[] = [];
  let restoreBuiltins: (() => Promise<void>) | undefined;
  let restoreModels: (() => Promise<void>) | undefined;
  let user: () => Promise<Session>;
  /** Streams the tests opened: closed in `afterAll` whatever a test left. */
  const streams: SseStream[] = [];

  async function stream(session: Session): Promise<SseStream> {
    const opened = await openStream(harness.app, session);
    streams.push(opened);
    await opened.next('ready');
    return opened;
  }

  beforeAll(async () => {
    harness = await createTestApp({ workers: true });
    harness.model.completeText({ text: 'Conversation title' });
    admin = await seedSuperAdmin(harness.app, `e2e-admin-${randomUUID()}`);
    users.push(admin.id);
    restoreModels = await useRunModels(harness.app, admin, {
      chat: { id: DEFAULT_MODEL, ...HAIKU_TEST_PRICES },
    });
    restoreBuiltins = await pointBuiltinsAt(harness.app, admin, DEFAULT_MODEL);
    const role = await allowRole(harness.app, admin, {
      name: 'task-tracker',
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

  /** Waits until the conversation is free and its last entry is the answer `text`. */
  function untilAnswered(
    api: ChatApi,
    threadId: string,
    text: string,
  ): Promise<ConversationView> {
    return waitFor(
      () => api.history(threadId),
      (view) => {
        const last = view.entries.at(-1);
        return (
          view.chat.status === 'idle' &&
          view.pending.length === 0 &&
          last?.kind === 'model_answer' &&
          last.content.text === text
        );
      },
      `the answer "${text}"`,
    );
  }

  /** Sends `task` to the conversation; the chat answers it with the `tracker_report` calls, one model step each, then with text. */
  async function reportTurn(
    api: ChatApi,
    threadId: string,
    task: string,
    reports: readonly Record<string, unknown>[],
  ): Promise<ConversationView> {
    const script = harness.model.script(
      { task },
      reports.map((args) => ({ calls: [{ tool: TRACKER_REPORT_TOOL, args }] })),
      { thereafter: { text: `Done: ${task}` } },
    );
    await api.send(threadId, task);
    const view = await untilAnswered(api, threadId, `Done: ${task}`);
    expect(script.calls.length).toBeGreaterThanOrEqual(1);
    return view;
  }

  it(
    'every task route answers another user, an administrator included, as for a missing task and changes nothing; the list is the caller own',
    async () => {
      const a = await user();
      const b = await user();
      const apiA = chatApi(harness.app, a);
      const trackerA = trackerOf(apiA);
      const title = 'TT1: sort out the weekend alerts';
      const description = 'TT1: production first';
      const start = startMessage({ title, description, comments: [] });
      harness.model.script({ task: start }, [], {
        thereafter: { text: 'TT1: on it.' },
      });
      const task = await trackerA.create(title, description);
      const { conversationId } = await trackerA.delegate(task.id);
      await untilAnswered(apiA, conversationId, 'TT1: on it.');
      // Read it, so its state stays put while the others try
      const read = await apiA.history(conversationId);
      await apiA.raw('put', `/threads/${conversationId}/seen`, {
        throughSeq: read.entries.at(-1)?.seq,
      });
      const before = await trackerA.get(task.id);
      expect(before.status).toBe('in_progress');

      for (const other of [b, admin]) {
        const api = chatApi(harness.app, other);
        const own = await trackerOf(api).create('TT1: a task of my own', '');
        for (const route of TASK_ROUTES) {
          const label = `${route.method.toUpperCase()} ${route.path(':id')} ${JSON.stringify(route.body ?? null)}`;
          const foreign = await api.raw(
            route.method,
            route.path(task.id),
            route.body,
          );
          const missing = await api.raw(
            route.method,
            route.path(randomUUID()),
            route.body,
          );
          expect({
            route: label,
            status: foreign.status,
            body: foreign.body as unknown,
          }).toEqual({
            route: label,
            status: missing.status,
            body: missing.body as unknown,
          });
          expect({
            route: label,
            errorCode: (await expectError(foreign, 404)).errorCode,
          }).toEqual({ route: label, errorCode: 'TRACKER_TASK_NOT_FOUND' });
        }
        // The other user sees his own task only and got no conversation
        expect((await trackerOf(api).list()).map(({ id }) => id)).toEqual([
          own.id,
        ]);
        expect((await api.listThreads()).threads).toEqual([]);
      }

      // Nothing changed for the owner: the task, its list and the messages of its conversation
      expect(await trackerA.get(task.id)).toEqual(before);
      expect((await trackerA.list()).map(({ id }) => id)).toEqual([task.id]);
      const after = await apiA.history(conversationId);
      expect(userTexts(after)).toEqual([start]);
      expect(after.pending).toEqual([]);
    },
    TEST_TIMEOUT_MS,
  );

  it(
    'a delegation opens the task conversation and its chat reports on that task only, never closes or reopens it; a fork and an ordinary conversation have no tool and no task',
    async () => {
      const a = await user();
      const api = chatApi(harness.app, a);
      const tracker = trackerOf(api);
      const first = await tracker.create(
        'TT2: sort out the weekend alerts',
        'TT2: production and stage',
      );
      const second = await tracker.create('TT2: the second task', 'TT2: idle');
      await tracker.comment(first.id, 'TT2: last week it was the queue');
      const startOfFirst = startMessage({
        title: first.title,
        description: 'TT2: production and stage',
        comments: ['TT2: last week it was the queue', 'TT2: start with prod'],
      });
      const startOfSecond = startMessage({
        title: second.title,
        description: 'TT2: idle',
        comments: [],
      });
      // The first conversation: a report with a task id of the other task, then an attempt to close the task
      const reporting = harness.model.script(
        { task: startOfFirst },
        [
          {
            calls: [
              {
                tool: TRACKER_REPORT_TOOL,
                args: {
                  taskId: second.id,
                  comment: 'TT2: three alerts need the owner',
                  status: 'needs_decision',
                },
              },
            ],
          },
          {
            calls: [{ tool: TRACKER_REPORT_TOOL, args: { status: 'done' } }],
          },
        ],
        { thereafter: { text: 'TT2: reported.' } },
      );
      const idle = harness.model.script({ task: startOfSecond }, [], {
        thereafter: { text: 'TT2: nothing to do.' },
      });

      // The delegation: the conversation, the status, the note and the caption
      const delegated = await tracker.delegate(
        first.id,
        'TT2: start with prod',
      );
      const firstThread = delegated.conversationId;
      expect(delegated.task.status).toBe('in_progress');
      expect(delegated.task.conversations.map(({ id }) => id)).toEqual([
        firstThread,
      ]);
      const { conversationId: secondThread } = await tracker.delegate(
        second.id,
      );
      const reported = await untilAnswered(api, firstThread, 'TT2: reported.');
      await untilAnswered(api, secondThread, 'TT2: nothing to do.');
      expect(reported.thread.title).toBe(first.title);
      expect(reported.trackerTask).toEqual({
        id: first.id,
        title: first.title,
      });
      expect(userTexts(reported)).toEqual([startOfFirst]);
      expect(reporting.calls[0]?.toolDescriptions).toHaveProperty(
        TRACKER_REPORT_TOOL,
      );
      expect(idle.calls[0]?.toolDescriptions).toHaveProperty(
        TRACKER_REPORT_TOOL,
      );

      // The report is on the first task only; `done` is not the chat's to set
      expect(reportsOf(reported)).toEqual([
        ['success', null, 'Written on the task.'],
        [
          'refused',
          'invalid_arguments',
          // the refusal lists the statuses the chat may set
          expect.stringMatching(/in_review.*needs_decision/s),
        ],
      ]);
      const afterReport = await tracker.get(first.id);
      expect(afterReport.status).toBe('needs_decision');
      expect(feedOf(afterReport)).toEqual([
        ['created'],
        ['comment', 'user', 'TT2: last week it was the queue', null],
        ['comment', 'user', 'TT2: start with prod', firstThread],
        ['delegated', firstThread],
        ['comment', 'agent', 'TT2: three alerts need the owner', firstThread],
        ['status', 'agent', 'needs_decision', firstThread],
      ]);
      const secondFeed = [['created'], ['delegated', secondThread]];
      expect(feedOf(await tracker.get(second.id))).toEqual(secondFeed);

      // The user closes the task; the chat's next report keeps `done` and still leaves its comment
      await tracker.patch(first.id, { status: 'done' });
      const late = await reportTurn(
        api,
        firstThread,
        'TT-INT-2: anything new?',
        [{ comment: 'TT2: the alerts are quiet now', status: 'in_review' }],
      );
      expect(reportsOf(late).at(-1)).toEqual([
        'refused',
        'invalid_arguments',
        CLOSED_TEXT,
      ]);
      const closed = await tracker.get(first.id);
      expect(closed.status).toBe('done');
      expect(feedOf(closed).slice(6)).toEqual([
        ['status', 'user', 'done', null],
        ['comment', 'agent', 'TT2: the alerts are quiet now', firstThread],
      ]);

      // A fork of the task's conversation and an ordinary conversation: no task, no tool, nothing written
      const fork = await expectBody(
        api.raw('post', `/threads/${firstThread}/fork`),
        201,
        ThreadSummarySchema,
      );
      const { id: plain } = await api.createThread();
      // The fork's history inherits the three reports of its source; each conversation adds one refused call of its own
      for (const [threadId, inherited] of [
        [fork.id, ['success', 'refused', 'refused']],
        [plain, []],
      ] as const) {
        const task = `TT-INT-2: report from ${threadId}`;
        const script = harness.model.script(
          { task },
          [
            {
              calls: [
                {
                  tool: TRACKER_REPORT_TOOL,
                  args: { comment: 'TT2: written from outside' },
                },
              ],
            },
          ],
          { thereafter: { text: 'TT2: outside.' } },
        );
        await api.send(threadId, task);
        const outside = await untilAnswered(api, threadId, 'TT2: outside.');
        expect(outside.trackerTask).toBeNull();
        expect(script.calls[0]?.toolDescriptions).not.toHaveProperty(
          TRACKER_REPORT_TOOL,
        );
        expect(reportsOf(outside).map(([outcome]) => outcome)).toEqual([
          ...inherited,
          'refused',
        ]);
        expect(reportsOf(outside).at(-1)?.[1]).toBe('tool_not_in_definition');
      }
      expect(await tracker.get(first.id)).toEqual(closed);
      expect(feedOf(await tracker.get(second.id))).toEqual(secondFeed);
    },
    TEST_TIMEOUT_MS,
  );

  it(
    'a title change and a delete send summary for each conversation of the task to the owner only, a description or status change sends nothing; after the delete the conversations stay without a task and a report is refused',
    async () => {
      const a = await user();
      const b = await user();
      const api = chatApi(harness.app, a);
      const apiB = chatApi(harness.app, b);
      const tracker = trackerOf(api);
      const tab = await stream(a);
      const other = await stream(b);
      const title = 'TT3: sort out the weekend alerts';
      const start = startMessage({
        title,
        description: 'TT3: production first',
        comments: [],
      });
      harness.model.script({ task: start }, [], {
        thereafter: { text: 'TT3: on it.' },
      });
      const task = await tracker.create(title, 'TT3: production first');
      const threads = [
        (await tracker.delegate(task.id)).conversationId,
        (await tracker.delegate(task.id)).conversationId,
      ];
      for (const threadId of threads)
        await untilLine(tab, threadId, 'attention answer');
      expect(
        (await tracker.get(task.id)).conversations.map(({ id }) => id).sort(),
      ).toEqual([...threads].sort());

      // A title change: one summary per conversation, and the caption carries the new title
      await tracker.patch(task.id, { title: 'TT3: renamed once' });
      for (const threadId of threads)
        await untilLine(tab, threadId, 'change summary');
      expect((await api.history(threads[0] ?? '')).trackerTask).toEqual({
        id: task.id,
        title: 'TT3: renamed once',
      });

      // A description and a status change, then a title change: the next event of each conversation is the title's summary
      const marks = threads.map(
        (threadId) => liveLines(tab.events, threadId).length,
      );
      await tracker.patch(task.id, { description: 'TT3: stage too' });
      await tracker.patch(task.id, { status: 'in_review' });
      await tracker.patch(task.id, { title: 'TT3: renamed once' });
      await tracker.patch(task.id, { title: 'TT3: renamed twice' });
      for (const [index, threadId] of threads.entries()) {
        await untilLine(tab, threadId, 'change summary', 2);
        expect(liveLines(tab.events, threadId).slice(marks[index])).toEqual([
          'change summary',
        ]);
      }

      // The delete: one more summary per conversation; the conversations stay, without a task
      expect(
        (await api.raw('delete', `/tracker/tasks/${task.id}`)).status,
      ).toBe(204);
      for (const [index, threadId] of threads.entries()) {
        await untilLine(tab, threadId, 'change summary', 3);
        expect(liveLines(tab.events, threadId).slice(marks[index])).toEqual([
          'change summary',
          'change summary',
        ]);
        expect((await api.history(threadId)).trackerTask).toBeNull();
      }
      expect(await tracker.list()).toEqual([]);
      expect(
        (await api.listThreads()).threads.map(({ id }) => id).sort(),
      ).toEqual([...threads].sort());

      // The conversation goes on: its chat's report is refused, and no task holds it
      const bystander = await tracker.create('TT3: a bystander task', '');
      const late = await reportTurn(
        api,
        threads[0] ?? '',
        'TT-INT-3: report on the deleted task',
        [{ comment: 'TT3: written after the delete', status: 'in_review' }],
      );
      expect(reportsOf(late)).toEqual([
        ['refused', 'invalid_arguments', DELETED_TEXT],
      ]);
      expect(await tracker.get(bystander.id)).toEqual(bystander);

      // B writes last: every signal of A's is handed out before B's own answer, and B's stream carried B's conversation only
      const own = 'TT-INT-3: B own question';
      harness.model.script({ task: own }, [], {
        thereafter: { text: 'TT3: B answered.' },
      });
      const { id: ownThread } = await apiB.createThread();
      await apiB.send(ownThread, own);
      await untilLine(other, ownThread, 'attention answer');
      expect(
        new Set(
          other.events.flatMap((event) =>
            event.type === 'change' || event.type === 'attention'
              ? [(event.data as { threadId?: unknown }).threadId]
              : [],
          ),
        ),
      ).toEqual(new Set([ownThread]));
    },
    TEST_TIMEOUT_MS,
  );
});
