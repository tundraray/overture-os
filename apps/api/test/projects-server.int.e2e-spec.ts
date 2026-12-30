// Projects, the server side: who sees and changes a project, what an open document or file may be in a message, and what a
// closed project hides. Integration over the real AppModule and Postgres, workers on, scripted model, run by
// `pnpm --filter api test:e2e` against a test database.
//
// Design Doc: docs/features/hybrid-workspace/design-workspace.md, Testing.
//
// Proven elsewhere and not repeated here:
// - `self-learning-training.int.e2e-spec.ts`: the past tasks of a closed project and the trainer;
// - `space-server.int.e2e-spec.ts`: the levels of a document and a file;
// - unit `message-materials.spec.ts`: which message's open document a step reads.

import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { ConversationFiles } from '@overture-os/agents';
import { createLatch } from '@overture-os/agents/testing';
import {
  ConversationSearchResponseSchema,
  DelayedMessageSchema,
  ItemAudienceSchema,
  MentionOptionsResponseSchema,
  ProjectListResponseSchema,
  ProjectSchema,
  ProjectViewSchema,
  PromptHistoryResponseSchema,
  SendDelayedResponseSchema,
  START_AGENT_TOOL,
  ThreadFilesResponseSchema,
  ThreadSummarySchema,
  type ConversationView,
  type ForkRequest,
  type Screen,
} from '@overture-os/contracts';
import { waitFor } from '@overture-os/db/testing';

import { removeRunRows } from './support/access';
import {
  answerOf,
  chatApi,
  expectBody,
  type ChatApi,
  type Method,
} from './support/api';
import { chatReplies } from './support/chat-replies';
import { createTestApp, type TestApp } from './support/createTestApp';
import {
  BUILTIN,
  conversationsSetup,
  type ConversationsSetup,
} from './support/library';
import {
  agentDocument,
  createProject,
  openProjectTo,
} from './support/projects';
import { seedSuperAdmin, type Session } from './support/session';
import { openStream, type SseEvent, type SseStream } from './support/sseClient';

const TEST_TIMEOUT_MS = 180_000;
/** A term no pass of the suite reaches. */
const FAR_TERM = '2099-01-01T00:00:00Z';
/** Over the size a snapshot keeps in the message, so it becomes a file. */
const longText = (sentence: string) => `${sentence} `.repeat(400);

let harness: TestApp;
let admin: Session;
let setup: ConversationsSetup | undefined;
let replies: ReturnType<typeof chatReplies>;
const users: string[] = [];
const streams: SseStream[] = [];

beforeAll(async () => {
  harness = await createTestApp({ workers: true });
  harness.model.completeText({ text: 'Title' });
  replies = chatReplies(harness.model);
  admin = await seedSuperAdmin(harness.app, `e2e-admin-${randomUUID()}`);
  users.push(admin.id);
  setup = await conversationsSetup(harness.app, admin);
}, TEST_TIMEOUT_MS);

afterAll(async () => {
  if (harness === undefined) return;
  for (const stream of streams) stream.close();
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

/** A new user of the run's role. */
async function person(): Promise<ChatApi> {
  if (setup === undefined) throw new Error('the suite has no setup');
  const api = await setup.newUser();
  users.push(api.session.id);
  return api;
}

/** The project opened to one user. */
const openTo = (owner: ChatApi, projectId: string, holder: ChatApi) =>
  openProjectTo(owner, projectId, {
    users: [{ id: holder.session.id, level: 'view' }],
  });

/** Waits until the last entry of the conversation is the answer `text`. */
function untilAnswer(
  api: ChatApi,
  threadId: string,
  text: string,
): Promise<ConversationView> {
  return waitFor(
    () => api.history(threadId),
    ({ entries, pending }) => {
      const last = entries.at(-1);
      return (
        pending.length === 0 &&
        last?.kind === 'model_answer' &&
        last.content.text === text
      );
    },
    `the answer "${text}" in ${threadId}`,
  );
}

/** A conversation of the user started by `text`, answered `answer`. */
async function started(
  api: ChatApi,
  text: string,
  answer: string,
  projectId?: string,
): Promise<string> {
  const { id } = await api.createThread();
  await api.send(id, text, projectId === undefined ? {} : { projectId });
  await untilAnswer(api, id, answer);
  return id;
}

const threadIds = async (api: ChatApi) =>
  (await api.listThreads()).threads.map(({ id }) => id);

const projectNames = async (api: ChatApi) =>
  (
    await expectBody(
      api.raw('get', '/projects'),
      200,
      ProjectListResponseSchema,
    )
  ).projects.map(({ name }) => name);

/** The texts of the user's messages, in order. */
const messagesOf = (view: ConversationView): string[] =>
  view.entries.flatMap((entry) =>
    entry.kind === 'task' || entry.kind === 'user_message'
      ? [entry.content.text]
      : [],
  );

/** The mentions of the user's message `text`. */
function mentionsOf(view: ConversationView, text: string) {
  for (const entry of view.entries)
    if (
      (entry.kind === 'task' || entry.kind === 'user_message') &&
      entry.content.text === text
    )
      return entry.content.mentions;
  throw new Error(`no message "${text}"`);
}

/** Calls each route and compares every answer at once. */
async function expectAnswers(
  api: ChatApi,
  rows: readonly (readonly [string, Method, string, object?])[],
): Promise<void> {
  const answers: string[][] = [];
  for (const [, method, path, body] of rows)
    answers.push([
      answerOf(await api.raw(method, path, body)),
      `${method} ${path}`,
    ]);
  expect(answers).toEqual(
    rows.map(([answer, method, path]) => [answer, `${method} ${path}`]),
  );
}

describe('projects, the server side (real AppModule, real Postgres, scripted model)', () => {
  // Catches: a project or its owner's conversations and documents shown to someone it is not open to, an administrator
  //   included; a holder who reads the circle, renames the project or changes who it is open to; a holder by role or
  //   through everyone who is not counted; a conversation started in a project closed to its sender; a refused change that is written anyway; a changed circle without its audit
  //   record.
  it(
    'a stranger sees no project, a holder reads it with his own conversations only, its owner alone renames it and changes the circle, on record in the audit',
    async () => {
      replies.on('[pr1]', { text: 'PR1 ok.' });
      const [owner, holder, stranger] = [
        await person(),
        await person(),
        await person(),
      ];
      const { id: projectId } = await createProject(owner, 'PR1 Atlas');
      const path = `/projects/${projectId}`;
      await openTo(owner, projectId, holder);
      const ownerThread = await started(
        owner,
        '[pr1] of the owner',
        'PR1 ok.',
        projectId,
      );
      await agentDocument(harness.app, ownerThread, 'PR1 closed plan');
      const holderThread = await started(
        holder,
        '[pr1] of the holder',
        'PR1 ok.',
        projectId,
      );

      const circle = { everyone: 'view', roles: [], users: [] };
      const changes = (answer: string) =>
        [
          [answer, 'patch', path, { name: 'PR1 taken' }],
          [answer, 'put', `${path}/shares`, circle],
        ] as const;
      const hidden = '404 PROJECT_NOT_FOUND';
      for (const outsider of [stranger, chatApi(harness.app, admin)]) {
        expect(await projectNames(outsider)).not.toContain('PR1 Atlas');
        await expectAnswers(outsider, [
          [hidden, 'get', path],
          [hidden, 'put', `${path}/preferences`, { sidebarOpen: true }],
          ...changes(hidden),
        ]);
      }
      const refusedThread = randomUUID();
      await expectAnswers(stranger, [
        [
          hidden,
          'post',
          `/threads/${refusedThread}/messages`,
          { text: '[pr1] intruding', sendKey: randomUUID(), projectId },
        ],
      ]);
      // Read from the table: a conversation of a closed project would be hidden from its author's list
      const { rows: created } = await harness.pool.query(
        'SELECT id FROM app.conversations WHERE id = $1 OR owner_id = $2',
        [refusedThread, stranger.session.id],
      );
      expect(created).toEqual([]);
      await expectAnswers(holder, [
        ...changes('403 ITEM_FORBIDDEN'),
        ['404 THREAD_NOT_FOUND', 'get', `/threads/${ownerThread}/history`],
      ]);

      const seen = async (api: ChatApi) => {
        const view = await expectBody(
          api.raw('get', path),
          200,
          ProjectViewSchema,
        );
        return {
          name: view.name,
          threads: view.threads.map(({ id }) => id),
          documents: view.documents.map(({ title }) => title),
          holders: view.shares?.users.map(({ id }) => id),
        };
      };
      expect(await seen(holder)).toEqual({
        name: 'PR1 Atlas',
        threads: [holderThread],
        documents: [],
        holders: undefined,
      });
      expect(await seen(owner)).toEqual({
        name: 'PR1 Atlas',
        threads: [ownerThread],
        documents: ['PR1 closed plan'],
        holders: [holder.session.id],
      });

      // The owner's change of the circle takes the project from the holder and is on record; his rename is read by others
      await expectBody(
        owner.raw('patch', path, { name: 'PR1 Atlas two' }),
        200,
        ProjectSchema,
      );
      expect(await projectNames(holder)).toEqual(['PR1 Atlas two']);
      await openTo(owner, projectId, stranger);
      expect(await projectNames(holder)).toEqual([]);
      expect(await projectNames(stranger)).toEqual(['PR1 Atlas two']);
      const { rows: audit } = await harness.pool.query(
        `SELECT actor, before, after, outcome FROM app.audit_events
          WHERE kind = 'project_audience' AND object_type = 'project' AND object_id = $1 ORDER BY at, id`,
        [projectId],
      );
      const sample = (name: string, holders: readonly ChatApi[]) => ({
        name,
        ownerId: owner.session.id,
        everyone: null,
        roles: [],
        users: holders.map(({ session }) => ({
          id: session.id,
          level: 'view',
        })),
      });
      const record = {
        actor: owner.session.id,
        outcome: 'ok',
      };
      expect(audit).toEqual([
        {
          ...record,
          before: sample('PR1 Atlas', []),
          after: sample('PR1 Atlas', [holder]),
        },
        {
          ...record,
          before: sample('PR1 Atlas two', [holder]),
          after: sample('PR1 Atlas two', [stranger]),
        },
      ]);

      // Open to a role and to everyone, which only an administrator sets
      const adminApi = chatApi(harness.app, admin);
      const { id: wide } = await createProject(adminApi, 'PR1 Wide');
      expect(await projectNames(stranger)).not.toContain('PR1 Wide');
      for (const holders of [
        { roles: [{ id: setup?.roleId ?? '', level: 'view' as const }] },
        { everyone: 'view' as const },
      ]) {
        await openProjectTo(adminApi, wide, holders);
        expect(await projectNames(stranger)).toContain('PR1 Wide');
        await openProjectTo(adminApi, wide, {});
        expect(await projectNames(stranger)).not.toContain('PR1 Wide');
      }
    },
    TEST_TIMEOUT_MS,
  );

  // Catches: a request that names someone else's document or file, or a version the sender may not read, and still writes the
  //   message, the first message of a new conversation or the fork — the agent would then read the text to the sender.
  it(
    'a message, a delayed message and an edit that name a document, a version or a file closed to the sender write nothing',
    async () => {
      replies.on('[pr2]', { text: 'PR2 ok.' });
      const [owner, sender] = [await person(), await person()];
      const ownerThread = await started(owner, '[pr2] mine', 'PR2 ok.');
      const closed = await agentDocument(harness.app, ownerThread, 'Closed');
      const readOnly = await agentDocument(harness.app, ownerThread, 'Read');
      await expectBody(
        owner.raw('put', `/space/document/${readOnly}/audience`, {
          everyone: null,
          roles: [],
          users: [{ id: sender.session.id, level: 'view' }],
        }),
        200,
        ItemAudienceSchema,
      );
      const { id: fileId } = await harness.app.get(ConversationFiles).upload({
        ownerId: owner.session.id,
        name: 'closed.txt',
        bytes: Buffer.from('Closed file'),
        declaredType: 'text/plain',
      });
      const thread = await started(sender, '[pr2] first', 'PR2 ok.');
      const own = await agentDocument(harness.app, thread, 'Own');
      const documentScreen = (id: string, version = 1): Screen => ({
        kind: 'document',
        documentId: Number(id),
        version,
      });

      const send = (threadId: string, screen: Screen) =>
        sender.raw('post', `/threads/${threadId}/messages`, {
          text: '[pr2] sent',
          sendKey: randomUUID(),
          screen,
        });
      const edit = (screen: Screen) =>
        sender.raw('post', `/threads/${thread}/fork`, {
          edit: { seq: 1, text: '[pr2] edited', screen },
        } satisfies ForkRequest);
      const delay = async (screen: Screen) => {
        const { id } = await expectBody(
          sender.raw('post', `/threads/${thread}/delayed`, {
            text: '[pr2] delayed',
            sendAt: FAR_TERM,
            screen,
          }),
          201,
          DelayedMessageSchema,
        );
        return expectBody(
          sender.raw('post', `/threads/${thread}/delayed/${id}/send`),
          200,
          SendDelayedResponseSchema,
        );
      };

      const rows: readonly (readonly [string, Screen, string])[] = [
        [
          "another's document",
          documentScreen(closed),
          '404 DOCUMENT_NOT_FOUND',
        ],
        [
          'a version of a document he may only view',
          documentScreen(readOnly),
          '403 ITEM_FORBIDDEN',
        ],
        [
          'a version his document never had',
          documentScreen(own, 99),
          '404 DOCUMENT_NOT_FOUND',
        ],
        ["another's file", { kind: 'file', fileId }, '404 FILE_NOT_FOUND'],
      ];
      for (const [name, screen, refusal] of rows) {
        expect(answerOf(await send(thread, screen)), name).toBe(refusal);
      }
      // The other ways to send take the same check
      const { id: fresh } = await sender.createThread();
      const foreign = documentScreen(closed);
      expect({
        first: answerOf(await send(fresh, foreign)),
        edit: answerOf(await edit(foreign)),
        delayed: await delay(foreign),
      }).toEqual({
        first: '404 DOCUMENT_NOT_FOUND',
        edit: '404 DOCUMENT_NOT_FOUND',
        delayed: { refusal: 'not_accepted' },
      });
      const refused = await sender.history(thread);
      expect(messagesOf(refused)).toEqual(['[pr2] first']);
      expect(refused.pending).toEqual([]);
      expect(refused.delayed.map(({ refusal }) => refusal)).toEqual([
        'not_accepted',
      ]);
      expect(await threadIds(sender)).toEqual([thread]);

      // The same three requests with a version he may read go through
      const fork = await expectBody(
        edit(documentScreen(own)),
        201,
        ThreadSummarySchema,
      );
      await untilAnswer(sender, fork.id, 'PR2 ok.');
      expect(await delay(documentScreen(own))).toEqual({ refusal: null });
      expect(answerOf(await send(thread, documentScreen(own)))).toBe('202');
      const accepted = await waitFor(
        () => sender.history(thread),
        (view) => messagesOf(view).length === 3 && view.chat.status === 'idle',
        `the accepted messages of ${thread}`,
      );
      expect(messagesOf(accepted)).toEqual([
        '[pr2] first',
        '[pr2] delayed',
        '[pr2] sent',
      ]);
    },
    TEST_TIMEOUT_MS,
  );

  // Catches: the author's own conversation left in a list, in the search or at an address after the project is closed to
  //   him, or its fork left outside the project; its events or answer parts still sent to him; a revoke that stops the running task or loses its result; a mention
  //   of it in an open conversation, or the file of that mention's snapshot, that still tells its id, title or text; the
  //   snapshot of an open document given to a person; a conversation, a mention or events that do not return with the access.
  it(
    'a closed project takes its conversations from their author everywhere, mentions included, while the running task finishes; the access brings all of it back',
    async () => {
      const [owner, author] = [await person(), await person()];
      const { id: projectId } = await createProject(owner, 'PR3 Atlas');
      await openTo(owner, projectId, author);

      // The conversation of the project: its helper is held in the middle of its work
      const held = createLatch();
      const prompt = 'PR3 count the rows';
      harness.model.script({ task: prompt }, [
        { text: 'PR3 helper done.', latch: held },
      ]);
      replies.on('[pr3-work]', { text: 'PR3 the helper has reported.' }, [
        {
          calls: [
            {
              tool: START_AGENT_TOOL,
              args: {
                agent: BUILTIN.generalPurpose.name,
                description: 'PR3 rows',
                prompt,
              },
            },
          ],
        },
        { text: 'PR3 helper started.' },
      ]);
      const { id: thread } = await author.createThread();
      const stream = await openStream(
        harness.app,
        author.session,
        `thread:${thread}`,
      );
      streams.push(stream);
      await stream.next('ready');
      await author.send(
        thread,
        `[pr3-work] ${longText('The zephyrquartz ledger is wrong.')}`,
        { projectId },
      );
      const working = await untilAnswer(author, thread, 'PR3 helper started.');
      await held.reached();
      const helper = working.agents[0]?.agentId ?? '';
      const title = 'PR3 Zephyrquartz talk';
      await author.renameThread(thread, title);
      replies.on('[pr3-open]', { text: 'PR3 noted.' });
      // A fork of an idle conversation of the project: one with a running helper is not forked
      const idle = await started(
        author,
        '[pr3-open] in the project',
        'PR3 noted.',
        projectId,
      );
      const { id: fork } = await expectBody(
        author.raw('post', `/threads/${idle}/fork`),
        201,
        ThreadSummarySchema,
      );
      expect((await author.history(fork)).thread.id).toBe(fork);

      // A conversation outside projects with a mention of it, sent over a long document
      const open = await started(author, '[pr3-open] first', 'PR3 noted.');
      const documentId = await agentDocument(
        harness.app,
        open,
        'PR3 report',
        longText('Every row of the report.'),
      );
      const mentioning = '[pr3-open] look at that';
      const mention = { kind: 'conversation', id: thread } as const;
      await author.send(open, mentioning, {
        mentions: [mention],
        screen: {
          kind: 'document',
          documentId: Number(documentId),
          version: 1,
        },
      });
      await waitFor(
        () => author.history(open),
        (view) =>
          view.chat.status === 'idle' &&
          messagesOf(view).length === 2 &&
          view.entries.at(-1)?.kind === 'model_answer',
        `the second answer in ${open}`,
      );
      await expectBody(
        author.raw('post', `/threads/${open}/delayed`, {
          text: 'PR3 later',
          sendAt: FAR_TERM,
          mentions: [mention],
        }),
        201,
        DelayedMessageSchema,
      );
      const { rows: snapshots } = await harness.pool.query<{
        id: string;
        openDocument: boolean;
      }>(
        `SELECT id, open_document AS "openDocument" FROM app.files WHERE owner_id = $1 ORDER BY open_document`,
        [author.session.id],
      );
      expect(snapshots.map(({ openDocument }) => openDocument)).toEqual([
        false,
        true,
      ]);
      const [mentionFile = '', documentFile = ''] = snapshots.map(
        ({ id }) => id,
      );

      /** Everything the open conversation gives its owner, as one text. */
      const openConversation = async () => {
        const files = await author.raw('get', `/threads/${open}/files`);
        await expectBody(files, 200, ThreadFilesResponseSchema);
        const exported = await author.raw('get', `/threads/${open}/export`);
        expect(exported.status).toBe(200);
        const view = await author.history(open);
        return {
          view,
          text: [JSON.stringify(view), files.text, exported.text].join('\n'),
        };
      };
      /** Which lists name the conversation of the project. */
      const listedIn = async () => {
        const matches = await expectBody(
          author.raw('get', '/search?q=zephyrquartz'),
          200,
          ConversationSearchResponseSchema,
        );
        const options = await expectBody(
          author.raw('get', '/mentions?q=zephyrquartz'),
          200,
          MentionOptionsResponseSchema,
        );
        const prompts = await expectBody(
          author.raw('get', '/prompts'),
          200,
          PromptHistoryResponseSchema,
        );
        return {
          history: (await threadIds(author)).includes(thread),
          search: matches.matches.some(({ threadId }) => threadId === thread),
          mentions: options.conversations.some(({ id }) => id === thread),
          prompts: prompts.prompts.some(({ text }) =>
            text.includes('zephyrquartz'),
          ),
        };
      };
      const everywhere = {
        history: true,
        search: true,
        mentions: true,
        prompts: true,
      };
      /** The signals sent so far have reached the stream: they leave in order, so an answer elsewhere is the last. */
      const settled = async (marker: string) => {
        const id = await started(author, `[pr3-open] ${marker}`, 'PR3 noted.');
        await stream.until(
          (events) =>
            events.some(
              (event) =>
                event.type === 'attention' &&
                (event.data as { threadId: string }).threadId === id,
            ),
          `the answer of ${id}`,
        );
      };
      /** The types of the events and answer parts of the project's conversation. */
      const typesOf = (events: readonly SseEvent[]) =>
        new Set(
          events.flatMap(({ type, data }) => {
            const { threadId, agentId } = (data ?? {}) as {
              threadId?: string;
              agentId?: string;
            };
            return [threadId, agentId].some(
              (id) => id === thread || id === helper,
            )
              ? [type]
              : [];
          }),
        );

      // While the project is open
      expect(await listedIn()).toEqual(everywhere);
      const before = await openConversation();
      expect(mentionsOf(before.view, mentioning)).toEqual([
        expect.objectContaining({ ...mention, title, fileId: mentionFile }),
      ]);
      expect(before.text).not.toContain(documentFile);
      await settled('before');
      expect(typesOf(stream.events)).toEqual(
        new Set(['change', 'attention', 'delta']),
      );

      // Closed: the conversation is nowhere, and the open one tells nothing of it
      await openProjectTo(owner, projectId, {});
      const eventsBefore = stream.events.length;
      expect(await listedIn()).toEqual({
        history: false,
        search: false,
        mentions: false,
        prompts: false,
      });
      const noThread = '404 THREAD_NOT_FOUND';
      const noAgent = '404 AGENT_NOT_FOUND';
      const noFile = '404 FILE_NOT_FOUND';
      const message = () => ({
        text: '[pr3-work] more',
        sendKey: randomUUID(),
      });
      await expectAnswers(author, [
        [noThread, 'get', `/threads/${thread}`],
        [noThread, 'get', `/threads/${thread}/history`],
        [noThread, 'get', `/threads/${thread}/export`],
        [noThread, 'get', `/threads/${fork}/history`],
        [noThread, 'post', `/threads/${thread}/messages`, message()],
        [noThread, 'post', `/threads/${thread}/fork`],
        [
          noThread,
          'post',
          `/threads/${thread}/delayed`,
          { text: 'PR3 later', sendAt: FAR_TERM },
        ],
        [noAgent, 'get', `/agents/${helper}/history`],
        [noAgent, 'post', `/agents/${helper}/messages`, message()],
        [noAgent, 'post', `/agents/${helper}/stop`],
        [noFile, 'get', `/files/${mentionFile}`],
        [noFile, 'get', `/files/${mentionFile}/content`],
        [noFile, 'get', `/files/${documentFile}`],
        [noFile, 'get', `/files/${documentFile}/content`],
      ]);
      const closed = await openConversation();
      expect(mentionsOf(closed.view, mentioning)).toEqual([
        {
          kind: 'conversation',
          id: null,
          title: null,
          text: null,
          fileId: null,
        },
      ]);
      expect(closed.view.delayed.map(({ mentions }) => mentions)).toEqual([
        [{ kind: 'conversation', id: null }],
      ]);
      for (const secret of [
        thread,
        title,
        'zephyrquartz',
        mentionFile,
        documentFile,
      ])
        expect(closed.text).not.toContain(secret);

      // The task goes on to its result, and nothing of it reaches the author
      held.open();
      await waitFor(
        async () => {
          const { rowCount } = await harness.pool.query(
            `SELECT 1 FROM app.messages
              WHERE conversation_id = $1 AND kind = 'model_answer' AND content ->> 'text' = $2`,
            [thread, 'PR3 the helper has reported.'],
          );
          return rowCount;
        },
        (count) => count === 1,
        `the result of ${thread}`,
      );
      await settled('closed');
      expect(typesOf(stream.events.slice(eventsBefore))).toEqual(new Set());

      // Open again: the result, the mention, the lists and the events are back; the document's snapshot stays the agent's
      await openTo(owner, projectId, author);
      await untilAnswer(author, thread, 'PR3 the helper has reported.');
      expect((await author.agentPage(helper)).agent.status).toBe('completed');
      expect(await listedIn()).toEqual(everywhere);
      const after = await openConversation();
      expect(mentionsOf(after.view, mentioning)).toEqual(
        mentionsOf(before.view, mentioning),
      );
      expect(after.view.delayed.map(({ mentions }) => mentions)).toEqual([
        [mention],
      ]);
      expect(after.text).not.toContain(documentFile);
      await expectAnswers(author, [
        ['200', 'get', `/files/${mentionFile}/content`],
        [noFile, 'get', `/files/${documentFile}/content`],
      ]);
      const eventsClosed = stream.events.length;
      await author.send(thread, '[pr3-work] go on');
      await stream.until(
        (events) => typesOf(events.slice(eventsClosed)).has('attention'),
        `an event of ${thread}`,
      );
    },
    TEST_TIMEOUT_MS,
  );
});
