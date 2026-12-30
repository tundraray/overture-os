import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { userText } from '@overture-os/agents/testing';
import {
  MentionOptionsResponseSchema,
  NOTEPAD_CREATE_TOOL,
  PromptHistoryResponseSchema,
  ScheduleRunViewSchema,
  ScheduleViewSchema,
  SendMessageResponseSchema,
  ThreadDocumentsViewSchema,
  ThreadFilesResponseSchema,
  ThreadSummarySchema,
  TRACKER_REPORT_TOOL,
  TrackerDelegationResponseSchema,
  TrackerTaskViewSchema,
  type ConversationView,
  type HistoryEntry,
  type MentionRef,
  type ScheduleBody,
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
import { chatReplies, type ChatReply } from './support/chat-replies';
import { createTestApp, type TestApp } from './support/createTestApp';
import { pointBuiltinsAt } from './support/library';
import { createUser, seedSuperAdmin, type Session } from './support/session';

/** Bound of one test; the rows settle far sooner. */
const TEST_TIMEOUT_MS = 180_000;
/** The model of the file's built-in records: the chat runs on it. */
const DEFAULT_MODEL = runModel('claude-haiku-5-5');

type UserEntry = Extract<HistoryEntry, { kind: 'task' | 'user_message' }>;

/** The user's messages of a conversation, in order: the first is the root's `task`. */
function userEntries(view: ConversationView): UserEntry[] {
  return view.entries.filter(
    (entry): entry is UserEntry =>
      entry.kind === 'task' || entry.kind === 'user_message',
  );
}

/** The user's message with this text. */
function entryWith(view: ConversationView, text: string): UserEntry {
  const found = userEntries(view).find((entry) => entry.content.text === text);
  if (found === undefined) throw new Error(`No message "${text}"`);
  return found;
}

/** The text of the user's message as the model read it in the call: the last user message with `marker`. */
function modelRead(reply: ChatReply, call: number, marker: string): string {
  const messages = reply.calls[call]?.messages ?? [];
  for (const message of [...messages].reverse()) {
    if (message.role !== 'user') continue;
    const text = userText(message.content);
    if (text.includes(marker)) return text;
  }
  throw new Error(`Call ${call} read no message with ${marker}`);
}

/** A send with mentions (the chat helper sends text only). */
function sendWith(
  api: ChatApi,
  threadId: string,
  text: string,
  mentions: readonly MentionRef[],
) {
  return expectBody(
    api.raw('post', `/threads/${threadId}/messages`, {
      text,
      sendKey: randomUUID(),
      mentions,
    }),
    202,
    SendMessageResponseSchema,
  );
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

/** A new conversation from its first message, answered, under `title`. */
async function titled(
  api: ChatApi,
  text: string,
  title: string,
): Promise<string> {
  const { id } = await api.createThread();
  await api.send(id, text);
  await untilIdle(api, id, 1);
  await api.renameThread(id, title);
  return id;
}

function trackerOf(api: ChatApi) {
  return {
    create: (title: string, description: string) =>
      expectBody(
        api.raw('post', '/tracker/tasks', { title, description }),
        201,
        TrackerTaskViewSchema,
      ),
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
  };
}

function mentionOptions(api: ChatApi, query: string) {
  return expectBody(
    api.raw('get', `/mentions?${query}`),
    200,
    MentionOptionsResponseSchema,
  );
}

/** Puts or takes off the star of the message at `seq`: 204. */
async function star(
  api: ChatApi,
  method: 'put' | 'delete',
  threadId: string,
  seq: number,
): Promise<void> {
  const answer = await api.raw(
    method,
    `/threads/${threadId}/messages/${seq}/star`,
  );
  expect(answer.status).toBe(204);
}

function prompts(api: ChatApi, query = '') {
  return expectBody(
    api.raw('get', `/prompts${query === '' ? '' : `?${query}`}`),
    200,
    PromptHistoryResponseSchema,
  );
}

describe('composer-context / server - integration (real AppModule + real Postgres, scripted model)', () => {
  let harness: TestApp;
  let admin: Session;
  let roleId: string | undefined;
  /** Every user the file made: deleted in `afterAll`, their conversations, tasks and schedules by cascade. */
  const users: string[] = [];
  let restoreBuiltins: (() => Promise<void>) | undefined;
  let restoreModels: (() => Promise<void>) | undefined;
  let user: () => Promise<Session>;
  let replies: ReturnType<typeof chatReplies>;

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
      name: 'composer-context',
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

  it(
    'the options and the snapshots are the user own only; another user gets nothing of them, and his history and star routes answer as for a missing conversation',
    async () => {
      const a = await user();
      const b = await user();
      const apiA = chatApi(harness.app, a);
      const apiB = chatApi(harness.app, b);
      const trackerA = trackerOf(apiA);
      const secret = 'CC1 secret document text';
      replies.on('[cc1-alpha]', { text: 'CC1 noted.' }, [
        {
          calls: [
            {
              tool: NOTEPAD_CREATE_TOOL,
              args: {
                title: 'CC1 Alpha doc',
                description: 'CC1 notes',
                text: secret,
              },
            },
          ],
        },
      ]);
      replies.on('[cc1-plain]', { text: 'CC1 plain.' });
      const asked = replies.on('[cc1-b]', { text: 'CC1 nothing known.' });

      // A: the conversation with the document, the current one, a deleted one and two tasks; B: one of each
      const alpha = await titled(
        apiA,
        '[cc1-alpha] write the notes',
        'CC1 Alpha report',
      );
      const current = await titled(
        apiA,
        '[cc1-plain] current',
        'CC1 alpha current',
      );
      const gone = await titled(apiA, '[cc1-plain] gone', 'CC1 alpha gone');
      await apiA.deleteThread(gone);
      const doneTask = await trackerA.create('CC1 alpha task', 'CC1 secret');
      await trackerA.patch(doneTask.id, { status: 'done' });
      await trackerA.create('CC1 unrelated task', '');
      const bThread = await titled(apiB, '[cc1-plain] of B', 'CC1 alpha of B');
      const bTask = await trackerOf(apiB).create('CC1 alpha task of B', '');
      const { documents } = await expectBody(
        apiA.raw('get', `/threads/${alpha}/documents`),
        200,
        ThreadDocumentsViewSchema,
      );
      const documentId = String(documents[0]?.id);

      const optionsOf = async (api: ChatApi, query: string) => {
        const options = await mentionOptions(api, query);
        return {
          conversations: options.conversations.map(({ id, title }) => [
            id,
            title,
          ]),
          documents: options.documents.map(
            ({ id, threadId, title, threadTitle }) => [
              id,
              threadId,
              title,
              threadTitle,
            ],
          ),
          tasks: options.tasks.map(({ id, title, status }) => [
            id,
            title,
            status,
          ]),
        };
      };
      expect(await optionsOf(apiA, `q=ALPHA&threadId=${current}`)).toEqual({
        conversations: [[alpha, 'CC1 Alpha report']],
        documents: [[documentId, alpha, 'CC1 Alpha doc', 'CC1 Alpha report']],
        tasks: [[doneTask.id, 'CC1 alpha task', 'done']],
      });
      expect(await optionsOf(apiA, 'q=CC1%25')).toEqual({
        conversations: [],
        documents: [],
        tasks: [],
      });
      expect(await optionsOf(apiB, 'q=alpha')).toEqual({
        conversations: [[bThread, 'CC1 alpha of B']],
        documents: [],
        tasks: [[bTask.id, 'CC1 alpha task of B', 'todo']],
      });

      // B mentions A's objects by id: the message goes, nothing of them is known, and the view names them unavailable
      const foreign: MentionRef[] = [
        { kind: 'conversation', id: alpha },
        { kind: 'document', id: documentId, threadId: alpha },
        { kind: 'task', id: doneTask.id },
      ];
      const { id: bAsk } = await apiB.createThread();
      await sendWith(apiB, bAsk, '[cc1-b] what about these?', foreign);
      const bView = await untilIdle(apiB, bAsk, 1);
      expect(userEntries(bView)[0]?.content).toMatchObject({
        mentions: foreign.map((ref) => ({
          ...ref,
          title: null,
          text: null,
          fileId: null,
        })),
        files: [],
      });
      expect(bView.unavailableMentions).toEqual(foreign);
      const read = modelRead(asked, 0, '[cc1-b]');
      expect(read.match(/unavailable to them/g)).toHaveLength(3);
      expect(read).not.toContain('CC1 secret');
      expect(read).not.toContain('CC1 Alpha');

      // A stars the message of her conversation; B's history and star routes answer as for a missing conversation
      const alphaSeq =
        userEntries(await apiA.history(alpha))[0]?.seq ?? Number.NaN;
      await star(apiA, 'put', alpha, alphaSeq);
      const routes: readonly {
        method: Method;
        path: (id: string) => string;
      }[] = [
        { method: 'get', path: (id) => `/prompts?threadId=${id}` },
        {
          method: 'put',
          path: (id) => `/threads/${id}/messages/${alphaSeq}/star`,
        },
        {
          method: 'delete',
          path: (id) => `/threads/${id}/messages/${alphaSeq}/star`,
        },
      ];
      for (const route of routes) {
        const label = `${route.method} ${route.path(':id')}`;
        const foreignAnswer = await apiB.raw(route.method, route.path(alpha));
        const missing = await apiB.raw(route.method, route.path(randomUUID()));
        expect({
          route: label,
          status: foreignAnswer.status,
          body: foreignAnswer.body as unknown,
        }).toEqual({
          route: label,
          status: missing.status,
          body: missing.body as unknown,
        });
        expect({
          route: label,
          errorCode: (await expectError(foreignAnswer, 404)).errorCode,
        }).toEqual({ route: label, errorCode: 'THREAD_NOT_FOUND' });
      }
      expect(
        (await prompts(apiA, `threadId=${alpha}`)).prompts.map(
          ({ text, starred }) => [text, starred],
        ),
      ).toEqual([['[cc1-alpha] write the notes', true]]);
      expect((await prompts(apiB)).prompts.map(({ text }) => text)).toEqual([
        '[cc1-b] what about these?',
        '[cc1-plain] of B',
      ]);
    },
    TEST_TIMEOUT_MS,
  );

  it(
    'a send takes the snapshots once - a long one as a file of the user - a fork keeps them, an edit takes new ones; a task mention links nothing',
    async () => {
      const a = await user();
      const api = chatApi(harness.app, a);
      const tracker = trackerOf(api);
      replies.on('[cc2-source]', {
        text: `CC2 cause: ${'the disk was full. '.repeat(500)}`,
      });
      const ask = replies.on('[cc2-ask]', { text: 'CC2 report ready.' });
      const next = replies.on('[cc2-next]', { text: 'CC2 still.' });
      replies.on('[cc2-edit]', { text: 'CC2 edited.' });

      const source = await titled(
        api,
        '[cc2-source] find the cause',
        'CC2 outage review',
      );
      const task = await tracker.create(
        'CC2 billing task',
        'CC2 description one',
      );
      const refs: MentionRef[] = [
        { kind: 'conversation', id: source },
        { kind: 'task', id: task.id },
      ];
      const { id: thread } = await api.createThread();
      await sendWith(api, thread, '[cc2-ask] prepare the report', refs);
      const sent = await untilIdle(api, thread, 1);
      const [first] = userEntries(sent);
      if (first === undefined) throw new Error('No first message');

      // The long conversation is a file of the message and of the conversation; the task is inline
      expect(first.content.mentions).toEqual([
        {
          kind: 'conversation',
          id: source,
          title: 'CC2 outage review',
          text: null,
          fileId: expect.any(String),
        },
        {
          kind: 'task',
          id: task.id,
          title: 'CC2 billing task',
          text: expect.stringContaining('CC2 description one'),
          fileId: null,
        },
      ]);
      const fileId = first.content.mentions[0]?.fileId ?? '';
      expect(first.content.files.map(({ id, name }) => [id, name])).toEqual([
        [fileId, 'CC2 outage review.txt'],
      ]);
      const listed = await expectBody(
        api.raw('get', `/threads/${thread}/files`),
        200,
        ThreadFilesResponseSchema,
      );
      expect(
        listed.files.map(({ id, name, addedBy }) => [id, name, addedBy]),
      ).toEqual([[fileId, 'CC2 outage review.txt', null]]);
      const read = modelRead(ask, 0, '[cc2-ask]');
      expect(read).toContain(
        `the file "CC2 outage review.txt" (id ${fileId}): read it with read_file`,
      );
      expect(read).toContain('CC2 description one');
      expect(ask.calls[0]?.toolNames).not.toContain(TRACKER_REPORT_TOOL);
      expect(sent.trackerTask).toBeNull();
      expect((await tracker.get(task.id)).conversations).toEqual([]);

      // The mentioned change; the entry and the next turn keep the snapshot of the send
      await tracker.patch(task.id, { description: 'CC2 description two' });
      await api.renameThread(source, 'CC2 renamed');
      await api.send(thread, '[cc2-next] and now?');
      const later = await untilIdle(api, thread, 2);
      expect(userEntries(later)[0]).toEqual(first);
      const reread = modelRead(next, 0, '[cc2-ask]');
      expect(reread).toContain('CC2 description one');
      expect(reread).not.toContain('CC2 description two');
      expect(reread).not.toContain('CC2 renamed');

      // The mentioned conversation is deleted: the view names it unavailable
      await api.deleteThread(source);
      expect((await api.history(thread)).unavailableMentions).toEqual([
        { kind: 'conversation', id: source },
      ]);

      // A fork carries the message with its snapshots; an edit takes the task anew and no old snapshot file
      const fork = await expectBody(
        api.raw('post', `/threads/${thread}/fork`, { throughSeq: first.seq }),
        201,
        ThreadSummarySchema,
      );
      expect(
        userEntries(await api.history(fork.id))[0]?.content.mentions,
      ).toEqual(first.content.mentions);
      const edited = await expectBody(
        api.raw('post', `/threads/${thread}/fork`, {
          edit: {
            seq: first.seq,
            text: '[cc2-edit] the report again',
            mentions: [{ kind: 'task', id: task.id }],
          },
        }),
        201,
        ThreadSummarySchema,
      );
      const editedFirst = userEntries(await untilIdle(api, edited.id, 1))[0];
      expect(editedFirst?.content).toMatchObject({
        text: '[cc2-edit] the report again',
        mentions: [
          {
            kind: 'task',
            id: task.id,
            title: 'CC2 billing task',
            text: expect.stringContaining('CC2 description two'),
            fileId: null,
          },
        ],
        files: [],
      });
    },
    TEST_TIMEOUT_MS,
  );

  it(
    'the history lists each own sent text once, starred first, by pages; schedule and tracker start messages stay out, a forwarded comment stays',
    async () => {
      const a = await user();
      const b = await user();
      const api = chatApi(harness.app, a);
      const apiB = chatApi(harness.app, b);
      replies.on('[cc3]', { text: 'CC3 ok.' });
      replies.on('CC3 tracker task', { text: 'CC3 on it.' });
      const weekly = '[cc3] send the weekly report';
      const queue = '[cc3] check the queue';
      const scheduled = '[cc3] scheduled instruction';
      const forwarded = '[cc3] forwarded comment';

      // The oldest: twenty texts of their own conversation
      const fillers = Array.from(
        { length: 20 },
        (_, index) => `[cc3] filler ${String(index + 1).padStart(2, '0')}`,
      );
      const { id: fillerThread } = await api.createThread();
      for (const filler of fillers) await api.send(fillerThread, filler);
      await untilIdle(api, fillerThread, fillers.length);

      // The same text in two conversations, another user's too; a schedule's message; a tracker start and a comment
      const { id: first } = await api.createThread();
      await api.send(first, queue);
      await untilIdle(api, first, 1);
      await api.send(first, weekly);
      await untilIdle(api, first, 2);
      const { id: second } = await api.createThread();
      await api.send(second, weekly);
      await untilIdle(api, second, 1);
      const { id: bThread } = await apiB.createThread();
      await apiB.send(bThread, weekly);
      await untilIdle(apiB, bThread, 1);
      const schedule = await expectBody(
        api.raw('post', '/schedules', {
          instruction: scheduled,
          agentId: null,
          rule: { kind: 'once', date: '2099-01-01', time: '09:00' },
          timeZone: 'UTC',
          target: 'this_conversation',
          conversationId: second,
          language: 'en',
          access: 'read',
        } satisfies ScheduleBody),
        201,
        ScheduleViewSchema,
      );
      await expectBody(
        api.raw('post', `/schedules/${schedule.id}/run`),
        200,
        ScheduleRunViewSchema,
      );
      const secondView = await untilIdle(api, second, 2);
      expect(entryWith(secondView, scheduled).content).toMatchObject({
        schedule: expect.objectContaining({ scheduleId: schedule.id }),
        files: [],
        mentions: [],
      });
      const task = await expectBody(
        api.raw('post', '/tracker/tasks', {
          title: 'CC3 tracker task',
          description: '',
        }),
        201,
        TrackerTaskViewSchema,
      );
      const { conversationId: taskThread } = await expectBody(
        api.raw('post', `/tracker/tasks/${task.id}/delegations`, {
          agentId: null,
          language: 'en',
        }),
        201,
        TrackerDelegationResponseSchema,
      );
      await untilIdle(api, taskThread, 1);
      await expectBody(
        api.raw('post', `/tracker/tasks/${task.id}/comments`, {
          text: forwarded,
          forward: true,
        }),
        201,
        TrackerTaskViewSchema,
      );
      await untilIdle(api, taskThread, 2);

      const rows = async (query = '') =>
        (await prompts(api, query)).prompts.map(
          ({ text, threadId, starred }) => [text, threadId, starred],
        );
      const newestFillers = [...fillers]
        .reverse()
        .map((filler) => [filler, fillerThread, false]);
      expect(await rows()).toEqual([
        [forwarded, taskThread, false],
        [weekly, second, false],
        [queue, first, false],
        ...newestFillers.slice(0, 17),
      ]);
      expect(await rows(`threadId=${second}`)).toEqual([
        [weekly, second, false],
      ]);
      expect(await rows(`threadId=${taskThread}`)).toEqual([
        [forwarded, taskThread, false],
      ]);
      const searched = await prompts(api, 'q=WEEKLY');
      expect(searched.prompts.map(({ text }) => text)).toEqual([weekly]);
      expect(searched.prompts[0]?.marks).not.toEqual([]);

      // A star on the older message stars the text; the second page goes on in the unstarred group
      const firstWeekly = entryWith(await api.history(first), weekly).seq;
      const secondWeekly = entryWith(secondView, weekly).seq;
      await star(api, 'put', first, firstWeekly);
      const page = await prompts(api);
      expect(
        page.prompts.map(({ text, threadId, starred }) => [
          text,
          threadId,
          starred,
        ]),
      ).toEqual([
        [weekly, second, true],
        [forwarded, taskThread, false],
        [queue, first, false],
        ...newestFillers.slice(0, 17),
      ]);
      expect(page.nextCursor).not.toBeNull();
      expect(
        (
          await prompts(
            api,
            `cursor=${encodeURIComponent(page.nextCursor ?? '')}`,
          )
        ).prompts.map(({ text }) => text),
      ).toEqual(newestFillers.slice(17).map(([text]) => text));
      expect((await api.history(second)).starredSeqs).toEqual([secondWeekly]);

      // Taken off through the other message: off every message of the text
      await star(api, 'delete', second, secondWeekly);
      expect((await api.history(first)).starredSeqs).toEqual([]);
      expect((await rows())[1]).toEqual([weekly, second, false]);

      // A star only in a deleted conversation stars nothing; that conversation's texts leave
      await star(api, 'put', first, firstWeekly);
      await api.deleteThread(first);
      expect((await rows()).slice(0, 3)).toEqual([
        [forwarded, taskThread, false],
        [weekly, second, false],
        [fillers[19], fillerThread, false],
      ]);
    },
    TEST_TIMEOUT_MS,
  );
});
