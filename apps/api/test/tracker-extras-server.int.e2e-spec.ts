// tracker-extras / server - API integration (real AppModule + real Postgres, workers on, scripted model)
// Design Doc: docs/features/tracker-extras/design-server.md, KD-5 .. KD-7, Flows 1 .. 3, Contract Definitions, Invariants.
// PRD: docs/features/tracker-extras/prd.md AC-01.x .. AC-05.x, NFR-02; DC-1 .. DC-8 of the design.
// Test type: Integration, run by `pnpm --filter api test:e2e` (never in the default `vitest run`).
// Run only against a test database (DATABASE_URL): this config migrates it on load.
//
// Harness, naming and isolation as in `task-tracker-server.int.e2e-spec.ts`: `createTestApp({ workers: true })`, unique employees
// per test, the SSE client of `support/sseClient.ts`, no sleeps (synchronise on rows and events). A delegation's script is keyed by
// its start message, written here as a literal: that the script answers is the proof the message reached the agent with exactly
// these lines. A message with mentions is answered by a marker (`support/chat-replies.ts`): the model reads mention lines around it.
//
// Budget: Integration 4, E2E 0.
//
// Proven elsewhere and not repeated here:
// - unit `packages/contracts/src/conversations/tracker.spec.ts`: the label rule (trim, case, duplicates, length, count, control
//   characters); zod's own refusals of an empty patch, a malformed due date or an unknown priority (library behaviour).
// - unit `apps/api/src/chat/task-text.spec.ts`: every line of the task text and when it is left out, in both languages.
// - `task-tracker-server.int.e2e-spec.ts`: rights on every task route by id, `tracker_report` rules, a title change's `summary`.
// - `packages/db/test/migrations.e2e-spec.ts`: the priority CHECK and the parent's cascade.
// - not automated: a restart in the middle of a delete (AC-04.8: one `DELETE` in one transaction); NFR-01 (timing).

import { randomUUID } from 'node:crypto';
import {
  type ConversationView,
  LiveEventSchema,
  type MentionRef,
  SendMessageResponseSchema,
  TRACKER_REPORT_TOOL,
  TrackerDelegationResponseSchema,
  TrackerTaskListResponseSchema,
  TrackerTaskViewSchema,
} from '@overture-os/contracts';
import { waitFor } from '@overture-os/db/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  allowRole,
  HAIKU_TEST_PRICES,
  removeRunRows,
  runModel,
  useRunModels,
} from './support/access';
import { type ChatApi, chatApi, expectBody, expectError } from './support/api';
import { chatReplies } from './support/chat-replies';
import { createTestApp, type TestApp } from './support/createTestApp';
import { pointBuiltinsAt } from './support/library';
import {
  createEmployee,
  seedSuperAdmin,
  type Session,
} from './support/session';
import { openStream, type SseEvent, type SseStream } from './support/sseClient';

/** Bound of one test; the rows and events settle far sooner. */
const TEST_TIMEOUT_MS = 120_000;
/** The model of the file's built-in records: the chat runs on it. */
const DEFAULT_MODEL = runModel('claude-haiku-5-5');

/** What follows the task's text in the start message of a delegation to the chat agent in English (design, start message). */
const START_RULES = [
  '',
  'Work on this task yourself.',
  'Report on the task with tracker_report: a comment on how the work goes;',
  'status in_review when the work is done, needs_decision when the employee must decide something.',
  'The task changes only through these calls.',
];

/** The tracker routes as one employee sees them. */
function trackerOf(api: ChatApi) {
  return {
    create: (title: string, description: string, parentId?: string) =>
      expectBody(
        api.raw('post', '/tracker/tasks', {
          title,
          description,
          ...(parentId === undefined ? {} : { parentId }),
        }),
        201,
        TrackerTaskViewSchema,
      ),
    /** `query` — the query string without `?`. */
    list: async (query = '') =>
      (
        await expectBody(
          api.raw('get', `/tracker/tasks${query === '' ? '' : `?${query}`}`),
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
    /** Delegates to the chat agent, in English. */
    delegate: (id: string) =>
      expectBody(
        api.raw('post', `/tracker/tasks/${id}/delegations`, {
          agentId: null,
          language: 'en',
        }),
        201,
        TrackerDelegationResponseSchema,
      ),
  };
}

/** The employee's messages of a conversation, in order: its first message is the root's `task`. */
function userTexts(view: ConversationView): string[] {
  return view.entries.flatMap((entry) =>
    entry.kind === 'task' || entry.kind === 'user_message'
      ? [entry.content.text]
      : [],
  );
}

/** How many `change` `summary` events of one conversation the stream carried, checked against the contract. */
function summaries(events: readonly SseEvent[], threadId: string): number {
  return events.filter((event) => {
    if (event.type !== 'change') return false;
    const parsed = LiveEventSchema.parse({
      type: event.type,
      data: event.data,
    });
    return (
      parsed.type === 'change' &&
      parsed.data.threadId === threadId &&
      parsed.data.kind === 'summary'
    );
  }).length;
}

describe('tracker-extras / server - integration (real AppModule + real Postgres, scripted model)', () => {
  let harness: TestApp;
  let admin: Session;
  let roleId: string | undefined;
  /** Every user the file made: deleted in `afterAll`, their conversations and tasks by cascade. */
  const users: string[] = [];
  let restoreBuiltins: (() => Promise<void>) | undefined;
  let restoreModels: (() => Promise<void>) | undefined;
  let employee: () => Promise<Session>;
  let replies: ReturnType<typeof chatReplies>;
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
    replies = chatReplies(harness.model);
    admin = await seedSuperAdmin(harness.app, `e2e-admin-${randomUUID()}`);
    users.push(admin.id);
    restoreModels = await useRunModels(harness.app, admin, {
      chat: { id: DEFAULT_MODEL, ...HAIKU_TEST_PRICES },
    });
    restoreBuiltins = await pointBuiltinsAt(harness.app, admin, DEFAULT_MODEL);
    const role = await allowRole(harness.app, admin, {
      name: 'tracker-extras',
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

  /** Delegates the task; the chat answers the exact `start` message with `answer`, so an answer proves the message. */
  async function delegateWith(
    api: ChatApi,
    taskId: string,
    start: string,
    answer: string,
  ): Promise<{ threadId: string; view: ConversationView }> {
    harness.model.script({ task: start }, [], {
      thereafter: { text: answer },
    });
    const { conversationId } = await trackerOf(api).delegate(taskId);
    return {
      threadId: conversationId,
      view: await untilAnswered(api, conversationId, answer),
    };
  }

  // INT-1 -------------------------------------------------------------------------------------------------------------
  // AC: AC-04.9 "a subtask under another employee's task by its id - the same answer as for a missing task, nothing created."
  //   AC-02.4, NFR-02 "the label filter, the subtask counts and the parent of a row read only the employee's own tasks."
  //   Contract: `parentId` longer than 36 characters - 400 (it is logged before the check).
  // Business constraint: rights and isolation between users.
  // Catches: (1) the parent read without the owner condition, so B hangs a subtask on A's task (it would then show in A's view,
  //   A's counts and A's cascade); (2) a foreign parent answered differently from a missing or a malformed one (a leak in itself);
  //   (3) the label filter or `status=all` without the owner condition; (4) an unbounded `parentId` reaching the log.
  it(
    'INT-1 AC-04.9, AC-02.4, NFR-02: a subtask under another employee task answers as under a missing one and is not created; the label filter, the counts and the subtasks are the caller own',
    async () => {
      const a = await employee();
      const b = await employee();
      const apiB = chatApi(harness.app, b);
      const trackerA = trackerOf(chatApi(harness.app, a));
      const trackerB = trackerOf(apiB);
      const aTask = await trackerA.create('TX1: A parent', '');
      await trackerA.patch(aTask.id, { labels: ['tx1-shared'] });
      const aSubtask = await trackerA.create('TX1: A subtask', '', aTask.id);
      const bTask = await trackerB.create('TX1: B task', '');
      await trackerB.patch(bTask.id, { labels: ['tx1-shared'] });
      const aBefore = await trackerA.get(aTask.id);

      const subtaskUnder = (parentId: string) =>
        apiB.raw('post', '/tracker/tasks', {
          title: 'TX1: B subtask',
          description: '',
          parentId,
        });
      const missing = await subtaskUnder(randomUUID());
      expect((await expectError(missing, 404)).errorCode).toBe(
        'TRACKER_TASK_NOT_FOUND',
      );
      for (const parentId of [aTask.id, 'not-a-uuid']) {
        const answer = await subtaskUnder(parentId);
        expect({ parentId, status: answer.status, body: answer.body }).toEqual({
          parentId,
          status: missing.status,
          body: missing.body,
        });
      }
      expect(
        (await expectError(subtaskUnder('x'.repeat(37)), 400)).errorCode,
      ).toBe('VALIDATION_FAILED');

      // Nothing was created: each employee lists and counts his own tasks only
      for (const query of ['status=all', 'status=all&label=tx1-shared']) {
        expect((await trackerB.list(query)).map(({ id }) => id)).toEqual([
          bTask.id,
        ]);
      }
      expect(
        (await trackerA.list('status=all&label=tx1-shared')).map(
          ({ id, subtaskCounts }) => [id, subtaskCounts],
        ),
      ).toEqual([[aTask.id, { done: 0, total: 1 }]]);
      expect(aBefore.subtasks.map(({ id }) => id)).toEqual([aSubtask.id]);
      expect(await trackerA.get(aTask.id)).toEqual(aBefore);
    },
    TEST_TIMEOUT_MS,
  );

  // INT-2 -------------------------------------------------------------------------------------------------------------
  // AC: AC-04.1 "a subtask is created with priority none, no due date and no labels; the parent does not change." AC-04.2 "a subtask
  //   of a subtask - 409, nothing created." DC-6 "the task's view lists its subtasks of every status in the order they were created."
  //   AC-04.4, DC-5 "a task's row counts all its subtasks - done of those not cancelled - whatever the filter hides; a subtask's row
  //   names its parent when the filter hides the parent." DC-4 "`status=all` lists every status." AC-03.1 "by due date: nearest
  //   first, none last." AC-03.2 "by priority: urgent first." AC-03.3 "ties - recently changed first." AC-01.3 "`dueDate: null`
  //   removes the due date." DC-1 "a patch of one new field is accepted."
  // Business constraint: data integrity of what the list shows (the order and the counts live in one query - no unit test sees them).
  // Catches: (1) a new field not written by the repository (its closed insert and change types); (2) a subtask that inherits the
  //   parent's fields or touches the parent; (3) a nested subtask let through; (4) counts taken over the filtered rows ("0 of 2"),
  //   or counting cancelled ones; (5) a parent title lost when the parent is filtered out; (6) a wrong order key, nulls first, or
  //   ties in creation order; (7) `status=all` read as the default open filter.
  it(
    'INT-2 AC-01.3, AC-03.1 .. AC-03.3, AC-04.1, AC-04.2, AC-04.4, DC-1, DC-4 .. DC-6: subtasks start empty under one level only; the list counts and names parents past its filter and orders by due date and priority with ties recently changed first',
    async () => {
      const a = await employee();
      const tracker = trackerOf(chatApi(harness.app, a));
      const parent = await tracker.create('TX2: parent', '');
      const parentPatched = await tracker.patch(parent.id, {
        priority: 'high',
        dueDate: '2026-12-20',
        labels: ['tx2-parent'],
      });
      const subtasks = [];
      for (const [title, status] of [
        ['TX2: done one', 'done'],
        ['TX2: done two', 'done'],
        ['TX2: open', 'todo'],
        ['TX2: in review', 'in_review'],
        ['TX2: cancelled', 'cancelled'],
      ] as const) {
        const subtask = await tracker.create(title, '', parent.id);
        if (status !== 'todo') await tracker.patch(subtask.id, { status });
        subtasks.push(subtask);
      }
      const [first] = subtasks;
      if (first === undefined) throw new Error('No subtask');
      expect({
        priority: first.priority,
        dueDate: first.dueDate,
        labels: first.labels,
        parent: first.parent,
        subtaskCounts: first.subtaskCounts,
        subtasks: first.subtasks,
      }).toEqual({
        priority: 'none',
        dueDate: null,
        labels: [],
        parent: { id: parent.id, title: 'TX2: parent' },
        subtaskCounts: { done: 0, total: 0 },
        subtasks: [],
      });
      const nested = await chatApi(harness.app, a).raw(
        'post',
        '/tracker/tasks',
        { title: 'TX2: nested', description: '', parentId: first.id },
      );
      expect((await expectError(nested, 409)).errorCode).toBe(
        'TRACKER_NESTED_SUBTASK',
      );

      // The parent's view: every subtask oldest first, the counts over all of them, the parent itself untouched
      const parentView = await tracker.get(parent.id);
      expect(
        parentView.subtasks.map(({ title, status }) => [title, status]),
      ).toEqual([
        ['TX2: done one', 'done'],
        ['TX2: done two', 'done'],
        ['TX2: open', 'todo'],
        ['TX2: in review', 'in_review'],
        ['TX2: cancelled', 'cancelled'],
      ]);
      expect(parentView.subtaskCounts).toEqual({ done: 2, total: 4 });
      expect(parentView.updatedAt).toBe(parentPatched.updatedAt);

      // A closed parent with an open subtask
      const closedParent = await tracker.create('TX2: closed parent', '');
      const child = await tracker.create('TX2: child', '', closedParent.id);
      await tracker.patch(closedParent.id, { status: 'done' });

      // The open list hides the closed rows but counts and names past them
      const open = await tracker.list();
      expect(
        open
          .toSorted((x, y) => x.title.localeCompare(y.title))
          .map(({ title, parent: of, subtaskCounts }) => [
            title,
            of?.title ?? null,
            subtaskCounts,
          ]),
      ).toEqual([
        ['TX2: child', 'TX2: closed parent', { done: 0, total: 0 }],
        ['TX2: in review', 'TX2: parent', { done: 0, total: 0 }],
        ['TX2: open', 'TX2: parent', { done: 0, total: 0 }],
        ['TX2: parent', null, { done: 2, total: 4 }],
      ]);
      expect(open.find(({ id }) => id === child.id)?.parent).toEqual({
        id: closedParent.id,
        title: 'TX2: closed parent',
      });

      // The order: T1 .. T4 changed in this order, so T4 is the most recent
      const sorted = [];
      for (const title of ['TX2: T1', 'TX2: T2', 'TX2: T3', 'TX2: T4'])
        sorted.push(await tracker.create(title, ''));
      const changes = [
        { dueDate: '2026-12-10', priority: 'low' },
        { dueDate: '2026-12-05', priority: 'urgent' },
        { priority: 'low', status: 'done' },
        { dueDate: '2026-12-10', priority: 'urgent' },
      ];
      for (const [index, task] of sorted.entries())
        await tracker.patch(task.id, {
          labels: ['tx2-sort'],
          ...changes[index],
        });
      const titles = async (query: string) =>
        (await tracker.list(`label=tx2-sort&${query}`)).map(({ title }) =>
          title.replace('TX2: ', ''),
        );
      for (const [query, expected] of [
        ['status=all', ['T4', 'T3', 'T2', 'T1']],
        ['status=all&sort=due_date', ['T2', 'T4', 'T1', 'T3']],
        ['status=all&sort=priority', ['T4', 'T2', 'T3', 'T1']],
        ['sort=due_date', ['T2', 'T4', 'T1']],
      ] as const)
        expect({ query, titles: await titles(query) }).toEqual({
          query,
          titles: expected,
        });

      // One new field alone: the due date goes, and T2 joins the tasks without one, recently changed first
      const cleared = await tracker.patch(sorted[1]?.id ?? '', {
        dueDate: null,
      });
      expect(cleared.dueDate).toBeNull();
      expect(await titles('status=all&sort=due_date')).toEqual([
        'T4',
        'T1',
        'T2',
        'T3',
      ]);
    },
    TEST_TIMEOUT_MS,
  );

  // INT-3 -------------------------------------------------------------------------------------------------------------
  // AC: AC-04.7 "deleting a task deletes its subtasks; the conversations of both stay and keep working." AC-04.8 "no subtask without
  //   its parent." DC-7 "each conversation of the task and of its subtasks gets `change` `summary`, and its view reads
  //   `trackerTask: null`."
  // Business constraint: data integrity (the cascade's scope) and the employee's open tabs.
  // Catches: (1) a delete that leaves the subtasks, or takes another task's subtasks, or the conversations; (2) the signal sent to
  //   the task's own conversations only, so an open subtask conversation keeps the caption of a deleted task; (3) the subtask
  //   conversations read after the delete, when the links are gone; (4) a signal to a conversation of a task that stays.
  it(
    'INT-3 AC-04.7, AC-04.8, DC-7: a delete takes the task and its subtasks only; every conversation of both gets summary and loses its task, a bystander keeps its own',
    async () => {
      const a = await employee();
      const api = chatApi(harness.app, a);
      const tracker = trackerOf(api);
      const tab = await stream(a);
      const parent = await tracker.create('TX3: parent', '');
      const subtask = await tracker.create('TX3: subtask', '', parent.id);
      const bystander = await tracker.create('TX3: bystander', '');
      const bystanderSubtask = await tracker.create(
        'TX3: bystander subtask',
        '',
        bystander.id,
      );
      const parentThread = (
        await delegateWith(
          api,
          parent.id,
          [
            'Task from the tracker',
            'Title: TX3: parent',
            'Status: in_progress',
            'Subtasks:',
            '- TX3: subtask: todo',
            ...START_RULES,
          ].join('\n'),
          'TX3: on the parent.',
        )
      ).threadId;
      const subtaskThread = (
        await delegateWith(
          api,
          subtask.id,
          [
            'Task from the tracker',
            'Title: TX3: subtask',
            'Status: in_progress',
            'Parent task: TX3: parent',
            ...START_RULES,
          ].join('\n'),
          'TX3: on the subtask.',
        )
      ).threadId;
      const bystanderThread = (
        await delegateWith(
          api,
          bystander.id,
          [
            'Task from the tracker',
            'Title: TX3: bystander',
            'Status: in_progress',
            'Subtasks:',
            '- TX3: bystander subtask: todo',
            ...START_RULES,
          ].join('\n'),
          'TX3: on the bystander.',
        )
      ).threadId;
      const threads = [parentThread, subtaskThread, bystanderThread];
      const before = new Map(
        threads.map((id) => [id, summaries(tab.events, id)]),
      );

      expect(
        (await api.raw('delete', `/tracker/tasks/${parent.id}`)).status,
      ).toBe(204);
      for (const threadId of [parentThread, subtaskThread]) {
        await tab.until(
          (events) =>
            summaries(events, threadId) === (before.get(threadId) ?? 0) + 1,
          `summary of ${threadId}`,
        );
        expect((await api.history(threadId)).trackerTask).toBeNull();
      }
      await expectError(api.raw('get', `/tracker/tasks/${subtask.id}`), 404);
      expect(
        (await tracker.list('status=all')).map(({ id }) => id).sort(),
      ).toEqual([bystander.id, bystanderSubtask.id].sort());
      expect(
        (await tracker.get(bystander.id)).subtasks.map(({ id }) => id),
      ).toEqual([bystanderSubtask.id]);
      expect(
        (await api.listThreads()).threads.map(({ id }) => id).sort(),
      ).toEqual([...threads].sort());
      expect((await api.history(bystanderThread)).trackerTask).toEqual({
        id: bystander.id,
        title: 'TX3: bystander',
      });

      // A later write of the bystander's own: its summary is the only one its conversation got since the delete
      await tracker.patch(bystander.id, { title: 'TX3: bystander renamed' });
      const bystanderBefore = before.get(bystanderThread) ?? 0;
      await tab.until(
        (events) => summaries(events, bystanderThread) >= bystanderBefore + 1,
        'summary of the bystander rename',
      );
      expect(summaries(tab.events, bystanderThread)).toBe(bystanderBefore + 1);
    },
    TEST_TIMEOUT_MS,
  );

  // INT-4 -------------------------------------------------------------------------------------------------------------
  // AC: AC-05.1 .. AC-05.3 "the start message carries the priority, the due date, the labels, the subtasks with their statuses, and
  //   for a subtask its parent's title and description." AC-05.4 "a change of the due date after the delegation writes nothing to
  //   the conversation." DC-8 "a task mention's snapshot carries the same lines." AC-04.6 "delegating the parent does not touch its
  //   subtasks; a report from its conversation changes the parent only; delegating a subtask does not touch the parent."
  // Business constraint: what the agent is told about the task, and isolation of one task from another.
  // Catches: (1) a delegation that reads the task text without the new fields, the parent or the subtasks (the service's
  //   reads, not the pure function); (2) a mention snapshot built from other reads than the delegation's; (3) a field change that
  //   is pushed into the running conversation; (4) a delegation or a report that moves the statuses of the related tasks.
  it(
    'INT-4 AC-04.6, AC-05.1 .. AC-05.4, DC-8: the start message and a mention carry the priority, due date, labels, subtasks and parent; a later change writes nothing; delegations and reports move only their own task',
    async () => {
      const a = await employee();
      const api = chatApi(harness.app, a);
      const tracker = trackerOf(api);
      const parent = await tracker.create(
        'TX4: release 2.4',
        'TX4: ship on Friday',
      );
      await tracker.patch(parent.id, {
        priority: 'urgent',
        dueDate: '2026-12-10',
        labels: ['prod', 'report'],
      });
      const freeze = await tracker.create(
        'TX4: freeze the branch',
        '',
        parent.id,
      );
      const notes = await tracker.create('TX4: write the notes', '', parent.id);
      await tracker.patch(notes.id, { status: 'done' });
      const statusesOf = async () =>
        Object.fromEntries(
          await Promise.all(
            [parent, freeze, notes].map(
              async ({ id, title }) =>
                [title, (await tracker.get(id)).status] as const,
            ),
          ),
        );

      // The parent's delegation: the new lines, its subtasks untouched
      const parentText = [
        'Task from the tracker',
        'Title: TX4: release 2.4',
        'Description:',
        'TX4: ship on Friday',
        'Status: in_progress',
        'Priority: urgent',
        'Due date: 2026-12-10',
        'Labels: prod, report',
        'Subtasks:',
        '- TX4: freeze the branch: todo',
        '- TX4: write the notes: done',
      ].join('\n');
      const parentStart = [parentText, ...START_RULES].join('\n');
      const delegated = await delegateWith(
        api,
        parent.id,
        parentStart,
        'TX4: on the release.',
      );
      expect(userTexts(delegated.view)).toEqual([parentStart]);
      expect(await statusesOf()).toEqual({
        'TX4: release 2.4': 'in_progress',
        'TX4: freeze the branch': 'todo',
        'TX4: write the notes': 'done',
      });

      // A mention of the parent: the same lines, without the work and the report rules
      const asked = replies.on('[tx4-mention]', { text: 'TX4: noted.' });
      const { id: plain } = await api.createThread();
      const mentions: MentionRef[] = [{ kind: 'task', id: parent.id }];
      await expectBody(
        api.raw('post', `/threads/${plain}/messages`, {
          text: '[tx4-mention] what is left?',
          sendKey: randomUUID(),
          mentions,
        }),
        202,
        SendMessageResponseSchema,
      );
      const mentioned = await untilAnswered(api, plain, 'TX4: noted.');
      expect(asked.calls.length).toBeGreaterThanOrEqual(1);
      const [message] = mentioned.entries.flatMap((entry) =>
        entry.kind === 'task' || entry.kind === 'user_message' ? [entry] : [],
      );
      expect(message?.content.mentions.map(({ text }) => text)).toEqual([
        parentText,
      ]);

      // A later due date writes nothing to the conversation
      await tracker.patch(parent.id, { dueDate: '2026-12-20' });
      expect(
        (await api.history(delegated.threadId)).entries.map(({ seq }) => seq),
      ).toEqual(delegated.view.entries.map(({ seq }) => seq));

      // A report from the parent's conversation changes the parent only
      const turn = 'TX4: is the release ready?';
      harness.model.script(
        { task: turn },
        [
          {
            calls: [
              {
                tool: TRACKER_REPORT_TOOL,
                args: { comment: 'TX4: notes are out', status: 'in_review' },
              },
            ],
          },
        ],
        { thereafter: { text: `Done: ${turn}` } },
      );
      await api.send(delegated.threadId, turn);
      await untilAnswered(api, delegated.threadId, `Done: ${turn}`);
      expect(await statusesOf()).toEqual({
        'TX4: release 2.4': 'in_review',
        'TX4: freeze the branch': 'todo',
        'TX4: write the notes': 'done',
      });

      // A subtask's delegation: its parent's title and description, the parent untouched
      const freezeStart = [
        'Task from the tracker',
        'Title: TX4: freeze the branch',
        'Status: in_progress',
        'Parent task: TX4: release 2.4',
        'Parent task description:',
        'TX4: ship on Friday',
        ...START_RULES,
      ].join('\n');
      const freezeDelegated = await delegateWith(
        api,
        freeze.id,
        freezeStart,
        'TX4: on the freeze.',
      );
      expect(userTexts(freezeDelegated.view)).toEqual([freezeStart]);
      expect(await statusesOf()).toEqual({
        'TX4: release 2.4': 'in_review',
        'TX4: freeze the branch': 'in_progress',
        'TX4: write the notes': 'done',
      });
    },
    TEST_TIMEOUT_MS,
  );
});
